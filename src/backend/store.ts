import { mergeCategoryTreeWithDefaults } from "../shared/utilities/categoryHierarchyUtils";
import { create } from "zustand";
import { UserProfile, CartItem, Product, Category, StoreSettings, FeatureConfig, UserRewards, RewardTransaction, RewardsSectionConfig, RewardOffer, BrandCoupon, RewardOrder, VisualNestedSubcategory, InventoryBrandSection } from "../shared/types";
import { DEFAULT_FEATURES, DEFAULT_VOUCHERS, DEFAULT_BRAND_COUPONS, DEFAULT_REWARDS_CONFIG, CATEGORIES as DEFAULT_CATEGORIES } from "../shared/constants";
import { auth, db, handleFirestoreError, OperationType } from "./firebase/firebase";
import { doc, getDoc, setDoc, onSnapshot, collection, query, where, updateDoc, deleteDoc, arrayUnion } from "firebase/firestore";
import { onAuthStateChanged, User } from "firebase/auth";
import { cleanForFirestore } from "../shared/utilities/firestoreUtils";
import { PushService } from "./services/pushService";
import {
  VISUAL_NESTED_SUBCATEGORIES_COLLECTION,
  seedVisualNestedSubcategoriesIfEmpty,
  createVisualNestedSubcategory,
  updateVisualNestedSubcategory,
  deleteVisualNestedSubcategory,
  deleteAllVisualNestedSubcategories,
  reorderVisualNestedSubcategoriesInDb,
  assignProductToVisualNestedSubcategory,
  removeProductFromVisualNestedSubcategory,
  reassignProductVisualNestedSubcategory,
  assignMultipleProductsToVisualNestedSubcategory
} from "./services/visualNestedSubcategoryService";
import {
  INVENTORY_BRAND_SECTIONS_COLLECTION,
  DEFAULT_BRAND_SECTIONS,
  seedInventoryBrandSectionsIfEmpty,
  createInventoryBrandSection,
  renameInventoryBrandSection,
  deleteInventoryBrandSection,
  assignProductToBrandSection,
  bulkAssignProductsToBrandSection,
  getDeletedBrandSectionIds,
  recordDeletedBrandSectionId,
  isBrandSectionDeleted
} from "./services/inventoryBrandSectionService";


interface AuthState {
  user: UserProfile | null;
  loading: boolean;
  orderedProductIds: string[];
  setUser: (user: UserProfile | null) => void;
  initAuth: () => void;
}

let unsubscribeAuthState: (() => void) | null = null;

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: true,
  orderedProductIds: [],
  setUser: (user) => set({ user }),
  initAuth: () => {
    if (unsubscribeAuthState) {
      unsubscribeAuthState();
      unsubscribeAuthState = null;
    }

    let unsubscribeSnapshot: (() => void) | null = null;
    let unsubscribeOrdersSnapshot: (() => void) | null = null;

    unsubscribeAuthState = onAuthStateChanged(auth, (firebaseUser) => {
      // Clean up previous snapshot listener if it exists
      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
        unsubscribeSnapshot = null;
      }
      if (unsubscribeOrdersSnapshot) {
        unsubscribeOrdersSnapshot();
        unsubscribeOrdersSnapshot = null;
      }

      if (firebaseUser) {
        const lastUid = localStorage.getItem("viba_last_uid");
        if (lastUid && lastUid !== firebaseUser.uid) {
          // User switched accounts directly (e.g., via Google Auth) without logging out.
          // Clear previous user's local session to prevent leakage.
          localStorage.removeItem(`viba_cart_${lastUid}`);
        }
        localStorage.setItem("viba_last_uid", firebaseUser.uid);

        useCartStore.getState().setUid(firebaseUser.uid);
        useRewardsStore.getState().initRewards(firebaseUser.uid);
        // Subscribe to user details
        const docRef = doc(db, "users", firebaseUser.uid);
        unsubscribeSnapshot = onSnapshot(docRef, async (docSnap) => {
          if (docSnap.exists()) {
            const data = docSnap.data() as UserProfile;

            if (firebaseUser.email === 'vk311779@gmail.com' && data.role !== 'admin' && data.role !== 'super_admin') {
              try {
                await setDoc(docRef, { role: 'super_admin' }, { merge: true });
              } catch (err) {
                console.error("Failed to bootstrap super_admin role:", err);
                set({ user: { ...data, role: 'super_admin' }, loading: false });
              }
            } else {
              set({ user: data, loading: false });
            }

            // Sync cart from Firebase if present, or write local cart to Firebase
            if (data.cart && Array.isArray(data.cart)) {
              // Do not overwrite optimistic local cart while a cart write is in flight or pending
              if (pendingCartSyncCount === 0 && !docSnap.metadata.hasPendingWrites) {
                const localCart = useCartStore.getState().items;
                const liveProducts = useProductStore.getState().products;
                const hydratedCart = data.cart.map((remoteItem: any) => {
                  const liveProd = liveProducts.find(p => p.id === remoteItem.productId);
                  const localMatch = localCart.find(
                    l => l.productId === remoteItem.productId && (l.variantId || undefined) === (remoteItem.variantId || undefined)
                  );
                  return {
                    productId: remoteItem.productId,
                    variantId: remoteItem.variantId || undefined,
                    quantity: remoteItem.quantity || 1,
                    product: liveProd || remoteItem.product || localMatch?.product || null
                  };
                }).filter((item: any) => item.product !== null);

                const hasChanged =
                  hydratedCart.length !== localCart.length ||
                  hydratedCart.some((h: any, idx: number) => {
                    const l = localCart[idx];
                    return !l || l.productId !== h.productId || (l.variantId || undefined) !== (h.variantId || undefined) || l.quantity !== h.quantity;
                  });

                if (hasChanged) {
                  useCartStore.getState().setItems(hydratedCart as CartItem[]);
                }
              }
            } else if (pendingCartSyncCount === 0) {
              const currentCart = useCartStore.getState().items;
              if (currentCart.length > 0) {
                try {
                  syncCartToFirebase(currentCart);
                } catch (cartErr) {
                  console.error("[FIRESTORE WRITE ERROR] Failed to sync local cart to Firebase users collection on auth init:", cartErr);
                }
              }
            }
          } else {
            localStorage.removeItem("viba_last_uid");
            useCartStore.getState().setUid(null);
            set({ user: null, loading: false });
          }
        }, (error) => {
          handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}`, false);
          set({ loading: false });
        });

        // Subscribe to ordered products
        const ordersRef = collection(db, "orders");
        const ordersQuery = query(ordersRef, where("customerId", "==", firebaseUser.uid));
        unsubscribeOrdersSnapshot = onSnapshot(ordersQuery, (ordersSnap) => {
          const productIds = new Set<string>();
          ordersSnap.docs.forEach(docSnap => {
            const items = docSnap.data().items || [];
            items.forEach((item: any) => {
              if (item.productId) {
                productIds.add(item.productId);
              }
            });
          });
          set({ orderedProductIds: Array.from(productIds) });
        }, (error) => {
          handleFirestoreError(error, OperationType.LIST, `orders?customerId=${firebaseUser.uid}`, false);
        });
      } else {
        const lastUid = localStorage.getItem("viba_last_uid");
        if (lastUid) {
          // Completely clear the local session data for the previous account to prevent leakage
          localStorage.removeItem(`viba_cart_${lastUid}`);
          PushService.handleLogout(lastUid);
        }
        localStorage.removeItem("viba_last_uid");
        useCartStore.getState().setUid(null);
        useRewardsStore.getState().initRewards();
        set({ user: null, orderedProductIds: [], loading: false });
      }
    });
  },
}));

export interface AddItemResult {
  success: boolean;
  exists?: boolean;
  updated?: boolean;
  stockLimit?: boolean;
  limitReached?: boolean;
  outOfStock?: boolean;
}

interface CartState {
  items: CartItem[];
  setUid: (uid: string | null) => void;
  setItems: (items: CartItem[]) => void;
  addItem: (product: Product, quantity: number, variantId?: string) => AddItemResult;
  removeItem: (productId: string, variantId?: string) => void;
  updateQuantity: (productId: string, quantity: number, variantId?: string) => void;
  clearCart: () => void;
  syncWithProducts: (products: Product[]) => void;
  total: () => number;
}

let currentUid: string | null = localStorage.getItem("viba_last_uid");
let pendingCartSyncCount = 0;
const getCartKey = () => currentUid ? `viba_cart_${currentUid}` : "viba_cart_guest";

const syncCartToFirebase = (items: CartItem[]) => {
  if (currentUid) {
    const userRef = doc(db, 'users', currentUid);
    const cleanItems = items.map(item => ({
      productId: item.productId,
      variantId: item.variantId || null,
      quantity: item.quantity,
      product: item.product ? {
        id: item.product.id,
        name: item.product.name || '',
        price: item.product.price || 0,
        discountPrice: item.product.discountPrice || item.product.price || 0,
        mrp: item.product.mrp || item.product.price || 0,
        images: (item.product.images || []).slice(0, 4),
        primaryImage: item.product.primaryImage || item.product.images?.[0] || '',
        stock: item.product.stock || 0,
        inStock: item.product.inStock !== false,
        status: item.product.status || 'active',
        isCodAllowed: item.product.isCodAllowed !== false,
        isFreeDelivery: item.product.isFreeDelivery !== false,
        brand: item.product.brand || '',
        categoryId: item.product.categoryId || '',
        variantAttributesList: item.product.variantAttributesList || [],
        variants: (item.product.variants || []).map(v => ({
          id: v.id,
          name: v.name || '',
          sku: v.sku || '',
          barcode: v.barcode || '',
          color: v.color || '',
          colorName: v.colorName || '',
          colorHex: v.colorHex || '',
          size: v.size || '',
          shoeSize: v.shoeSize || '',
          storage: v.storage || '',
          ram: v.ram || '',
          shade: v.shade || '',
          volume: v.volume || '',
          material: v.material || '',
          model: v.model || '',
          price: v.price || 0,
          mrp: v.mrp || 0,
          discountPrice: v.discountPrice || 0,
          extraPrice: v.extraPrice || 0,
          stock: v.stock || 0,
          lowStockThreshold: v.lowStockThreshold || 0,
          weight: v.weight || '',
          dimensions: v.dimensions || '',
          image: v.image || '',
          images: v.images || [],
          attributes: v.attributes || {},
          attributeValues: v.attributeValues || {},
          disabled: v.disabled || false,
          status: v.status || 'active'
        }))
      } : null
    }));
    const payload = JSON.parse(JSON.stringify(cleanItems));
    pendingCartSyncCount += 1;
    setDoc(userRef, { cart: payload }, { merge: true })
      .catch(err => {
        console.error("Failed to sync cart to Firebase:", err);
      })
      .finally(() => {
        pendingCartSyncCount = Math.max(0, pendingCartSyncCount - 1);
      });
  }
};

export const useCartStore = create<CartState>((set, get) => ({
  items: JSON.parse(localStorage.getItem(getCartKey()) || "[]"),
  setUid: (uid) => {
    if (currentUid === uid) return;
    currentUid = uid;
    if (uid) {
      localStorage.setItem("viba_last_uid", uid);
    } else {
      localStorage.removeItem("viba_last_uid");
    }
    const newKey = getCartKey();
    const localItems = JSON.parse(localStorage.getItem(newKey) || "[]");
    set({ items: localItems });
  },
  setItems: (items) => {
    set({ items });
    localStorage.setItem(getCartKey(), JSON.stringify(items));
  },
  addItem: (product, quantity, variantId) => {
    const items = get().items;
    const MAX_CART_ITEMS = 100;

    // Find the relevant variant if variantId is provided
    let resolvedVariantId = variantId;
    let variant = resolvedVariantId && product.variants ? product.variants.find(v => v.id === resolvedVariantId) : null;

    // Validation: if variantId is provided but variant not found, don't add
    if (resolvedVariantId && !variant) {
      console.warn(`Attempted to add invalid variant ${resolvedVariantId} for product ${product.id}`);
      return { success: false };
    }

    // If no variantId was specified (e.g. quick Add to Cart from a product card) and base stock is 0/undefined,
    // fall back to the first active in-stock variant when available.
    if (!resolvedVariantId && (product.stock === undefined || product.stock <= 0) && Array.isArray(product.variants) && product.variants.length > 0) {
      const firstInStockVariant = product.variants.find(
        v => !v.disabled && v.status !== 'disabled' && (v.stock ?? 0) > 0
      );
      if (firstInStockVariant) {
        resolvedVariantId = firstInStockVariant.id;
        variant = firstInStockVariant;
      }
    }

    // Validation: Check stock & status for the selected variant or base product
    const availableStock = variant ? variant.stock : product.stock;
    if (product.inStock === false || product.status === 'out_of_stock' || product.status === 'inactive' || availableStock === undefined || availableStock <= 0) {
      return { success: false, outOfStock: true };
    }

    const normVariantId = resolvedVariantId || undefined;
    const existingIndex = items.findIndex(i => i.productId === product.id && (i.variantId || undefined) === normVariantId);

    if (existingIndex >= 0) {
      return { success: false, exists: true };
    }

    if (items.length >= MAX_CART_ITEMS) {
      return { success: false, limitReached: true };
    }

    const addQty = Math.min(quantity, availableStock);
    if (addQty <= 0) {
      return { success: false, outOfStock: true };
    }

    const newItems = [...items, { productId: product.id, variantId: normVariantId, quantity: addQty, product }];

    set({ items: newItems });
    localStorage.setItem(getCartKey(), JSON.stringify(newItems));
    syncCartToFirebase(newItems);
    return { success: true };
  },
  removeItem: (productId, variantId) => {
    const normVariantId = variantId || undefined;
    const newItems = get().items.filter(i => !(i.productId === productId && (i.variantId || undefined) === normVariantId));
    set({ items: newItems });
    localStorage.setItem(getCartKey(), JSON.stringify(newItems));
    syncCartToFirebase(newItems);
  },
  updateQuantity: (productId, quantity, variantId) => {
    const newItems = get().items.map(i => {
      if (i.productId === productId && (i.variantId || undefined) === (variantId || undefined)) {
        const product = i.product;
        const variant = i.variantId && product?.variants ? product.variants.find(v => v.id === i.variantId) : null;
        const availableStock = variant ? (variant.stock ?? 0) : (product?.stock ?? 0);
        const cappedQty = availableStock > 0 ? Math.max(1, Math.min(quantity, availableStock)) : Math.max(1, quantity);
        return { ...i, quantity: cappedQty };
      }
      return i;
    });
    set({ items: newItems });
    localStorage.setItem(getCartKey(), JSON.stringify(newItems));
    syncCartToFirebase(newItems);
  },
  clearCart: () => {
    set({ items: [] });
    localStorage.removeItem(getCartKey());
    syncCartToFirebase([]);
  },
  syncWithProducts: (products) => {
    if (!products || products.length === 0) return;
    const currentItems = get().items;
    if (currentItems.length === 0) return;

    let modified = false;
    let needsRemoteSync = false;

    const productMap = new Map<string, Product>();
    products.forEach(p => {
      if (p && p.id) productMap.set(p.id, p);
    });

    const validItems: CartItem[] = [];
    for (const item of currentItems) {
      const liveProd = productMap.get(item.productId);
      if (!liveProd || liveProd.inStock === false || liveProd.status === 'out_of_stock' || liveProd.status === 'inactive') {
        modified = true;
        needsRemoteSync = true;
        continue;
      }

      const variant = item.variantId ? liveProd.variants?.find(v => v.id === item.variantId) : null;
      if (item.variantId && !variant) {
        modified = true;
        needsRemoteSync = true;
        continue;
      }

      const stock = variant ? variant.stock : liveProd.stock;
      if (stock === undefined || stock <= 0) {
        modified = true;
        needsRemoteSync = true;
        continue;
      }

      let nextQty = item.quantity;
      if (nextQty > stock) {
        nextQty = stock;
        modified = true;
        needsRemoteSync = true;
      }

      const prev = item.product;
      const productChanged =
        !prev ||
        prev.name !== liveProd.name ||
        prev.price !== liveProd.price ||
        prev.discountPrice !== liveProd.discountPrice ||
        prev.mrp !== liveProd.mrp ||
        prev.stock !== liveProd.stock ||
        prev.inStock !== liveProd.inStock ||
        prev.status !== liveProd.status ||
        prev.primaryImage !== liveProd.primaryImage ||
        prev.isCodAllowed !== liveProd.isCodAllowed ||
        prev.isFreeDelivery !== liveProd.isFreeDelivery ||
        prev.brand !== liveProd.brand ||
        prev.categoryId !== liveProd.categoryId ||
        (prev as any).updatedAt !== (liveProd as any).updatedAt ||
        JSON.stringify(prev.images || []) !== JSON.stringify(liveProd.images || []) ||
        JSON.stringify(prev.variants || []) !== JSON.stringify(liveProd.variants || []);

      if (productChanged) {
        modified = true;
      }

      validItems.push({
        ...item,
        quantity: nextQty,
        product: liveProd,
      });
    }

    if (modified) {
      set({ items: validItems });
      localStorage.setItem(getCartKey(), JSON.stringify(validItems));
      if (needsRemoteSync) {
        syncCartToFirebase(validItems);
      }
    }
  },
  total: () => {
    return get().items.reduce((acc, item) => {
      const variant = item.variantId ? item.product.variants?.find(v => v.id === item.variantId) : null;
      const basePrice = (variant?.price && variant.price > 0)
        ? variant.price
        : (item.product.discountPrice || item.product.price);
      const finalPrice = (variant?.price && variant.price > 0)
        ? variant.price
        : (basePrice + (variant?.extraPrice || 0));
      return acc + finalPrice * item.quantity;
    }, 0);
  }
}));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === getCartKey()) {
      try {
        const parsed = JSON.parse(e.newValue || '[]');
        if (Array.isArray(parsed)) {
          useCartStore.setState({ items: parsed });
        }
      } catch {}
    }
  });
}

interface ProductStoreState {
  products: Product[];
  loading: boolean;
  initProducts: () => () => void;
}

let unsubscribeProductsStore: (() => void) | null = null;

export const useProductStore = create<ProductStoreState>((set) => ({
  products: [],
  loading: true,
  initProducts: () => {
    if (unsubscribeProductsStore) {
      unsubscribeProductsStore();
      unsubscribeProductsStore = null;
    }
    const q = collection(db, 'products');
    unsubscribeProductsStore = onSnapshot(q, (snapshot) => {
      const prods = snapshot.docs.map(docSnap => ({
        id: docSnap.id,
        ...docSnap.data()
      } as Product));
      set({ products: prods, loading: false });
      useCartStore.getState().syncWithProducts(prods);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'products', false);
      set({ loading: false });
    });
    return () => {
      if (unsubscribeProductsStore) {
        unsubscribeProductsStore();
        unsubscribeProductsStore = null;
      }
    };
  }
}));

interface CategoryState {
  categories: Category[];
  loading: boolean;
  initCategories: () => void;
  setCategories: (categories: Category[]) => void;
}

const CACHED_CATEGORIES_KEY = 'viba_cached_categories';

const getInitialCategories = (): Category[] => {
  if (typeof window !== 'undefined') {
    try {
      const cached = localStorage.getItem(CACHED_CATEGORIES_KEY) || localStorage.getItem('viba_categories_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return mergeCategoryTreeWithDefaults(parsed);
        }
      }
    } catch (e) {
      console.warn('Failed to parse cached categories from localStorage:', e);
    }
  }
  return mergeCategoryTreeWithDefaults([]);
};

let unsubscribeCategoriesStore: (() => void) | null = null;

export const useCategoryStore = create<CategoryState>((set, get) => {
  const initial = getInitialCategories();
  return {
    categories: initial,
    loading: initial.length === 0,
    setCategories: (categories: Category[]) => {
      const merged = mergeCategoryTreeWithDefaults(categories);
      if (typeof window !== 'undefined') {
        try {
          const json = JSON.stringify(merged);
          localStorage.setItem(CACHED_CATEGORIES_KEY, json);
          localStorage.setItem('viba_categories_cache', json);
        } catch (e) {
          console.warn('Failed to cache categories to localStorage:', e);
        }
      }
      set({ categories: merged });
    },
    initCategories: () => {
      if (unsubscribeCategoriesStore) {
        unsubscribeCategoriesStore();
        unsubscribeCategoriesStore = null;
      }
      const q = collection(db, 'categories');
      unsubscribeCategoriesStore = onSnapshot(q, (snapshot) => {
        if (!snapshot.empty) {
          const deletedMetaDoc = snapshot.docs.find(d => d.id === '_deleted_metadata');
          const externalDeletedIds = (deletedMetaDoc?.data()?.deletedIds as string[]) || [];

          const fetchedCategories = snapshot.docs
            .filter(d => d.id !== '_deleted_metadata')
            .map(doc => {
              const catData = { id: doc.id, ...doc.data() } as Category;
              return catData;
            });

          const mergedCats = mergeCategoryTreeWithDefaults(fetchedCategories, externalDeletedIds);
          mergedCats.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
          if (typeof window !== 'undefined') {
            try {
              const json = JSON.stringify(mergedCats);
              localStorage.setItem(CACHED_CATEGORIES_KEY, json);
              localStorage.setItem('viba_categories_cache', json);
            } catch (e) {
              console.warn('Failed to cache categories to localStorage:', e);
            }
          }
          set({ categories: mergedCats, loading: false });
        } else {
          const fallback = mergeCategoryTreeWithDefaults(get().categories.length > 0 ? get().categories : []);
          set({ categories: fallback, loading: false });
        }
      }, (error) => {
        handleFirestoreError(error, OperationType.LIST, 'categories', false);
        const fallback = mergeCategoryTreeWithDefaults(get().categories.length > 0 ? get().categories : []);
        set({ categories: fallback, loading: false });
      });
    }
  };
});

interface VisualNestedSubcategoryState {
  items: VisualNestedSubcategory[];
  loading: boolean;
  initVisualNestedSubcategories: () => void;
  addItem: (data: Omit<VisualNestedSubcategory, 'id' | 'createdAt' | 'updatedAt'>) => Promise<VisualNestedSubcategory>;
  updateItem: (id: string, updates: Partial<VisualNestedSubcategory>) => Promise<void>;
  deleteItem: (id: string, categoryId?: string, subCategoryId?: string) => Promise<void>;
  deleteAllItems: () => Promise<void>;
  toggleActive: (id: string, isActive: boolean) => Promise<void>;
  reorderItems: (ordered: VisualNestedSubcategory[]) => Promise<void>;
  assignProduct: (visualId: string, productId: string) => Promise<void>;
  removeProduct: (visualId: string, productId: string) => Promise<void>;
  reassignProduct: (fromVisualId: string, toVisualId: string, productId: string) => Promise<void>;
  assignMultipleProducts: (visualId: string, productIds: string[]) => Promise<void>;
  getByCategoryAndSubCategory: (categoryId?: string, subCategoryId?: string, nestedSubCategoryId?: string, parentTargetId?: string) => VisualNestedSubcategory[];
}

let unsubscribeVisualNestedStore: (() => void) | null = null;

export const useVisualNestedSubcategoryStore = create<VisualNestedSubcategoryState>((set, get) => ({
  items: [],
  loading: true,
  initVisualNestedSubcategories: () => {
    if (unsubscribeVisualNestedStore) {
      unsubscribeVisualNestedStore();
      unsubscribeVisualNestedStore = null;
    }
    const colRef = collection(db, VISUAL_NESTED_SUBCATEGORIES_COLLECTION);
    unsubscribeVisualNestedStore = onSnapshot(colRef, async (snapshot) => {
      if (!snapshot.empty) {
        const fetched = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        } as VisualNestedSubcategory));

        fetched.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
        set({ items: fetched, loading: false });
      } else {
        set({ items: [], loading: false });
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, VISUAL_NESTED_SUBCATEGORIES_COLLECTION, false);
      set({ loading: false });
    });
  },

  addItem: async (data) => {
    const newItem = await createVisualNestedSubcategory(data);
    set(state => ({ items: [...state.items, newItem].sort((a, b) => (a.order ?? 999) - (b.order ?? 999)) }));
    return newItem;
  },

  updateItem: async (id, updates) => {
    await updateVisualNestedSubcategory(id, updates);
    set(state => ({
      items: state.items.map(item => item.id === id ? { ...item, ...updates, updatedAt: new Date().toISOString() } : item)
    }));
  },

  deleteItem: async (id, categoryId, subCategoryId) => {
    await deleteVisualNestedSubcategory(id, categoryId, subCategoryId);
    set(state => ({
      items: state.items.filter(item => item.id !== id)
    }));
  },

  deleteAllItems: async () => {
    await deleteAllVisualNestedSubcategories();
    set({ items: [] });
  },

  toggleActive: async (id, isActive) => {
    await updateVisualNestedSubcategory(id, { isActive, isVisible: isActive });
    set(state => ({
      items: state.items.map(item => item.id === id ? { ...item, isActive, isVisible: isActive } : item)
    }));
  },

  reorderItems: async (ordered) => {
    set({ items: ordered });
    await reorderVisualNestedSubcategoriesInDb(ordered);
  },

  assignProduct: async (visualId, productId) => {
    await assignProductToVisualNestedSubcategory(visualId, productId);
    set(state => ({
      items: state.items.map(item => {
        if (item.id === visualId) {
          const current = item.productIds || [];
          return { ...item, productIds: Array.from(new Set([...current, productId])) };
        }
        return item;
      })
    }));
  },

  removeProduct: async (visualId, productId) => {
    await removeProductFromVisualNestedSubcategory(visualId, productId);
    set(state => ({
      items: state.items.map(item => {
        if (item.id === visualId) {
          return { ...item, productIds: (item.productIds || []).filter(id => id !== productId) };
        }
        return item;
      })
    }));
  },

  reassignProduct: async (fromVisualId, toVisualId, productId) => {
    await reassignProductVisualNestedSubcategory(fromVisualId, toVisualId, productId);
    set(state => ({
      items: state.items.map(item => {
        if (item.id === fromVisualId) {
          return { ...item, productIds: (item.productIds || []).filter(id => id !== productId) };
        }
        if (item.id === toVisualId) {
          const current = item.productIds || [];
          return { ...item, productIds: Array.from(new Set([...current, productId])) };
        }
        return item;
      })
    }));
  },

  assignMultipleProducts: async (visualId, productIds) => {
    await assignMultipleProductsToVisualNestedSubcategory(visualId, productIds);
    set(state => ({
      items: state.items.map(item => {
        if (item.id === visualId) {
          const current = item.productIds || [];
          return { ...item, productIds: Array.from(new Set([...current, ...productIds])) };
        }
        return item;
      })
    }));
  },

  getByCategoryAndSubCategory: (categoryId, subCategoryId, nestedSubCategoryId, parentTargetId) => {
    const all = get().items;
    return all.filter(item => {
      if (!item || item.isActive === false || item.isVisible === false) return false;
      if (parentTargetId) {
        return item.parentTargetId === parentTargetId || item.nestedSubCategoryId === parentTargetId || item.subCategoryId === parentTargetId;
      }
      if (nestedSubCategoryId) {
        return item.parentTargetId === nestedSubCategoryId || item.nestedSubCategoryId === nestedSubCategoryId;
      }
      if (subCategoryId) {
        return (item.parentTargetId === subCategoryId || (!item.nestedSubCategoryId && item.subCategoryId === subCategoryId)) && (!categoryId || item.categoryId === categoryId);
      }
      if (categoryId) {
        return item.categoryId === categoryId && (!item.subCategoryId || item.subCategoryId === 'all') && !item.nestedSubCategoryId;
      }
      return true;
    });
  }
}));

const DEFAULT_SETTINGS: StoreSettings = {
  minKeywords: 6,
  enableVoiceSearch: true,
  enableVisualSearch: true,
  enableBrandFilter: true,
  enableRatingFilter: true,
  enableDiscountFilter: true,
  enableAvailabilityFilter: true,
  enableBanner: true,
  returnWindowDays: 7,
  enableManualCancellation: false,

  // Delivery & Service Details Defaults
  enableCustomerSupport: true,
  customerSupportText: '24/7 Dedicated Customer Support',

  enableReturnPeriod: true,
  returnPeriodDays: 7,
  returnPeriodText: '7 Days Easy Return & Replacement',

  enableDoorstepCancellation: true,

  enableReturns: true,
  returnsText: 'Hassle-free Returns & Refunds',
  noReturnsText: 'Non-returnable Item',

  enableCod: true,

  enableFreeDelivery: true,

  enableWarranty: true,
  warrantyPeriod: '1 Year Brand Warranty',

  enableBrandSupport: true,
  brandSupportText: 'Official Brand Support & Service Available'
};

interface SettingsState {
  settings: StoreSettings;
  loading: boolean;
  initSettings: () => void;
  updateSettings: (newSettings: Partial<StoreSettings>) => Promise<void>;
}

let unsubscribeSettingsStore: (() => void) | null = null;

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loading: true,
  initSettings: () => {
    if (unsubscribeSettingsStore) {
      unsubscribeSettingsStore();
      unsubscribeSettingsStore = null;
    }
    const docRef = doc(db, 'settings', 'storeConfig');
    unsubscribeSettingsStore = onSnapshot(docRef, async (docSnap) => {
      if (docSnap.exists()) {
        set({ settings: { ...DEFAULT_SETTINGS, ...docSnap.data() as StoreSettings }, loading: false });
      } else {
        const currentUser = useAuthStore.getState().user;
        if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin')) {
          try {
            await setDoc(docRef, DEFAULT_SETTINGS);
            set({ settings: DEFAULT_SETTINGS, loading: false });
          } catch (e) {
            console.error('Failed to seed default settings', e);
            set({ settings: DEFAULT_SETTINGS, loading: false });
          }
        } else {
          set({ settings: DEFAULT_SETTINGS, loading: false });
        }
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, 'settings/storeConfig', false);
      set({ loading: false });
    });
  },
  updateSettings: async (newSettings: Partial<StoreSettings>) => {
    try {
      const docRef = doc(db, 'settings', 'storeConfig');
      await setDoc(docRef, newSettings, { merge: true });
    } catch (e) {
      console.error('Failed to update settings', e);
      throw e;
    }
  }
}));

// Shared Feature Registry Store (Synchronized in Real-Time for Desktop + Mobile)
interface FeatureState {
  features: FeatureConfig[];
  loading: boolean;
  initFeatures: () => void;
  isFeatureEnabled: (featureId: string) => boolean;
  updateFeature: (featureId: string, updates: Partial<FeatureConfig>) => Promise<void>;
  toggleFeature: (featureId: string, enabled: boolean) => Promise<void>;
}

let unsubscribeFeatureStore: (() => void) | null = null;

export const useFeatureStore = create<FeatureState>((set, get) => ({
  features: DEFAULT_FEATURES as FeatureConfig[],
  loading: true,
  initFeatures: () => {
    if (unsubscribeFeatureStore) {
      unsubscribeFeatureStore();
      unsubscribeFeatureStore = null;
    }
    const q = collection(db, 'features');
    unsubscribeFeatureStore = onSnapshot(q, (snapshot) => {
      if (!snapshot.empty) {
        const fetchedFeatures = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        } as FeatureConfig));

        // Auto-seed missing default features if admin
        const currentUser = useAuthStore.getState().user;
        if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin')) {
          DEFAULT_FEATURES.forEach(async (defFeature) => {
            const exists = fetchedFeatures.some(f => f.id === defFeature.id);
            if (!exists) {
              try {
                await setDoc(doc(db, 'features', defFeature.id), {
                  ...defFeature,
                  updatedAt: new Date().toISOString()
                });
              } catch (e) {
                console.error("Failed to seed feature:", defFeature.id, e);
              }
            }
          });
        }

        set({ features: fetchedFeatures, loading: false });
      } else {
        // Seed default features if collection is completely empty
        const currentUser = useAuthStore.getState().user;
        if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin')) {
          DEFAULT_FEATURES.forEach(async (defFeature) => {
            try {
              await setDoc(doc(db, 'features', defFeature.id), {
                ...defFeature,
                updatedAt: new Date().toISOString()
              });
            } catch (e) {
              console.error("Failed to seed default feature:", defFeature.id, e);
            }
          });
        }
        set({ features: DEFAULT_FEATURES as FeatureConfig[], loading: false });
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'features', false);
      set({ loading: false });
    });
  },
  isFeatureEnabled: (featureId: string) => {
    const feat = get().features.find(f => f.id === featureId);
    return feat ? feat.enabled : true;
  },
  updateFeature: async (featureId: string, updates: Partial<FeatureConfig>) => {
    try {
      const docRef = doc(db, 'features', featureId);
      await setDoc(docRef, { ...updates, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (e) {
      console.error(`Failed to update feature ${featureId}:`, e);
      throw e;
    }
  },
  toggleFeature: async (featureId: string, enabled: boolean) => {
    try {
      const docRef = doc(db, 'features', featureId);
      await setDoc(docRef, { enabled, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (e) {
      console.error(`Failed to toggle feature ${featureId}:`, e);
      throw e;
    }
  }
}));

// Shared Rewards Store (Synchronized for Desktop + Mobile)
interface RewardsState {
  config: RewardsSectionConfig;
  offers: RewardOffer[];
  rewardOrders: RewardOrder[];
  rewards: UserRewards | null;
  loading: boolean;
  initRewards: (userId?: string) => void;
  updateRewardsConfig: (updates: Partial<RewardsSectionConfig>) => Promise<void>;
  addRewardOffer: (offer: Omit<RewardOffer, 'id'>) => Promise<void>;
  updateRewardOffer: (offerId: string, updates: Partial<RewardOffer>) => Promise<void>;
  toggleRewardOffer: (offerId: string, active: boolean) => Promise<void>;
  deleteRewardOffer: (offerId: string) => Promise<void>;
  reorderRewardOffers: (offers: RewardOffer[]) => Promise<void>;
  placeRewardOrder: (orderData: Partial<RewardOrder>) => Promise<{ success: boolean; message: string; orderId?: string }>;
  confirmRewardOrderPayment: (orderId: string) => Promise<{ success: boolean; message: string }>;
  rejectRewardOrderPayment: (orderId: string, notes?: string) => Promise<{ success: boolean; message: string }>;
  markRewardOrderUsed: (orderId: string) => Promise<{ success: boolean; message: string }>;
  claimVoucher: (voucherId: string) => Promise<{ success: boolean; message: string; voucher?: any }>;
  addPoints: (points: number, title: string, description?: string) => Promise<void>;
  isCouponCodeUnique: (code: string, excludeId?: string) => boolean;
}

let unsubscribeRewardsConfig: (() => void) | null = null;
let unsubscribeRewardsOffers: (() => void) | null = null;
let unsubscribeRewardsOrders: (() => void) | null = null;
let unsubscribeUserRewards: (() => void) | null = null;

export const useRewardsStore = create<RewardsState>((set, get) => ({
  config: DEFAULT_REWARDS_CONFIG,
  offers: DEFAULT_BRAND_COUPONS,
  rewardOrders: [],
  rewards: null,
  loading: true,

  initRewards: (userId?: string) => {
    if (unsubscribeRewardsConfig) { unsubscribeRewardsConfig(); unsubscribeRewardsConfig = null; }
    if (unsubscribeRewardsOffers) { unsubscribeRewardsOffers(); unsubscribeRewardsOffers = null; }
    if (unsubscribeRewardsOrders) { unsubscribeRewardsOrders(); unsubscribeRewardsOrders = null; }
    if (unsubscribeUserRewards) { unsubscribeUserRewards(); unsubscribeUserRewards = null; }

    // 1. Subscribe to Global Rewards Config (settings/rewardsConfig)
    const configRef = doc(db, 'settings', 'rewardsConfig');
    unsubscribeRewardsConfig = onSnapshot(configRef, async (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data() as RewardsSectionConfig;
        set({ config: { ...DEFAULT_REWARDS_CONFIG, ...data } });
      } else {
        const currentUser = useAuthStore.getState().user;
        if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin')) {
          try {
            await setDoc(configRef, DEFAULT_REWARDS_CONFIG);
          } catch (e) {
            console.error("Failed to seed default rewards config:", e);
          }
        }
        set({ config: DEFAULT_REWARDS_CONFIG });
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, 'settings/rewardsConfig', false);
    });

    // 2. Subscribe to Reward Offers / Brand Coupons Collection (reward_offers)
    const offersColRef = collection(db, 'reward_offers');
    let hasSeededCoupons = false;
    unsubscribeRewardsOffers = onSnapshot(offersColRef, async (snapshot) => {
      if (!snapshot.empty) {
        hasSeededCoupons = true;
        const fetchedOffers = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        } as RewardOffer));

        fetchedOffers.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
        set({ offers: fetchedOffers });
      } else if (!hasSeededCoupons) {
        hasSeededCoupons = true;
        const currentUser = useAuthStore.getState().user;
        if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin')) {
          // Auto-seed DEFAULT_BRAND_COUPONS if empty on initial creation only
          DEFAULT_BRAND_COUPONS.forEach(async (vouch) => {
            try {
              await setDoc(doc(db, 'reward_offers', vouch.id), vouch);
            } catch (e) {
              console.error("Failed to seed default reward offer:", vouch.id, e);
            }
          });
        }
        set({ offers: DEFAULT_BRAND_COUPONS });
      } else {
        set({ offers: [] });
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'reward_offers', false);
    });

    // 3. Subscribe to Rewards Orders Collection (reward_orders)
    const currentUid = userId || useAuthStore.getState().user?.uid;
    const currentUserRole = useAuthStore.getState().user?.role;
    const ordersColRef = collection(db, 'reward_orders');
    const ordersQuery = ((currentUserRole !== 'admin' && currentUserRole !== 'super_admin') && currentUid)
      ? query(ordersColRef, where('userId', '==', currentUid))
      : ordersColRef;

    unsubscribeRewardsOrders = onSnapshot(ordersQuery, async (snapshot) => {
      if (!snapshot.empty) {
        const fetchedOrders = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        } as RewardOrder));

        fetchedOrders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        set({ rewardOrders: fetchedOrders });
      } else {
        set({ rewardOrders: [] });
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'reward_orders', false);
    });

    // 4. Subscribe to User Personal Rewards (user_rewards/{userId})
    if (!currentUid) {
      set({ rewards: null, loading: false });
      return;
    }

    const docRef = doc(db, 'user_rewards', currentUid);
    unsubscribeUserRewards = onSnapshot(docRef, async (docSnap) => {
      if (docSnap.exists()) {
        set({ rewards: docSnap.data() as UserRewards, loading: false });
      } else {
        const initialRewards: UserRewards = {
          userId: currentUid,
          pointsBalance: get().config.welcomeBonusPoints || 250,
          totalEarned: get().config.welcomeBonusPoints || 250,
          totalSpent: 0,
          tier: 'Silver',
          claimedVouchers: [],
          transactions: [
            {
              id: 'tx-welcome',
              userId: currentUid,
              title: 'Welcome Bonus',
              type: 'earned',
              points: get().config.welcomeBonusPoints || 250,
              date: new Date().toISOString(),
              description: 'Welcome gift for joining ViBa Mart Rewards!'
            }
          ]
        };

        try {
          await setDoc(docRef, initialRewards);
          set({ rewards: initialRewards, loading: false });
        } catch (err) {
          console.error("Failed to initialize user rewards doc:", err);
          set({ rewards: initialRewards, loading: false });
        }
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, `user_rewards/${currentUid}`, false);
      set({ loading: false });
    });
  },

  updateRewardsConfig: async (updates: Partial<RewardsSectionConfig>) => {
    try {
      const configRef = doc(db, 'settings', 'rewardsConfig');
      const payload = {
        ...updates,
        updatedAt: new Date().toISOString()
      };
      await setDoc(configRef, payload, { merge: true });

      // If 'enabled' status was updated, also sync feature registry
      if (typeof updates.enabled === 'boolean') {
        const featureRef = doc(db, 'features', 'rewards');
        await setDoc(featureRef, { enabled: updates.enabled, updatedAt: new Date().toISOString() }, { merge: true });
      }
    } catch (e) {
      console.error("Failed to update rewards config:", e);
      throw e;
    }
  },

  isCouponCodeUnique: (code: string, excludeId?: string) => {
    const clean = (code || '').trim().toUpperCase();
    if (!clean) return true;
    const match = get().offers.find(o => (o.code || '').trim().toUpperCase() === clean && o.id !== excludeId);
    return !match;
  },

  addRewardOffer: async (offerData: Omit<RewardOffer, 'id'>) => {
    try {
      if (offerData.code && !get().isCouponCodeUnique(offerData.code)) {
        throw new Error(`Coupon code '${offerData.code}' is already assigned to another product. Each product must have a unique coupon code.`);
      }
      const offerId = `vouch-${Date.now()}`;
      const newOffer: RewardOffer = {
        ...offerData,
        code: (offerData.code || '').trim().toUpperCase(),
        id: offerId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      const docRef = doc(db, 'reward_offers', offerId);
      await setDoc(docRef, newOffer);
      set((state) => ({ offers: [...state.offers, newOffer] }));
    } catch (e) {
      console.error("Failed to add reward offer:", e);
      throw e;
    }
  },

  updateRewardOffer: async (offerId: string, updates: Partial<RewardOffer>) => {
    try {
      if (updates.code && !get().isCouponCodeUnique(updates.code, offerId)) {
        throw new Error(`Coupon code '${updates.code}' is already assigned to another product. Each product must have a unique coupon code.`);
      }
      const payload = { ...updates, updatedAt: new Date().toISOString() };
      if (updates.code) {
        payload.code = updates.code.trim().toUpperCase();
      }
      const docRef = doc(db, 'reward_offers', offerId);
      await setDoc(docRef, payload, { merge: true });
      set((state) => ({
        offers: state.offers.map((offer) =>
          offer.id === offerId ? { ...offer, ...payload } : offer
        )
      }));
    } catch (e) {
      console.error(`Failed to update reward offer ${offerId}:`, e);
      throw e;
    }
  },

  toggleRewardOffer: async (offerId: string, active: boolean) => {
    try {
      const docRef = doc(db, 'reward_offers', offerId);
      await setDoc(docRef, { active, updatedAt: new Date().toISOString() }, { merge: true });
      set((state) => ({
        offers: state.offers.map((offer) =>
          offer.id === offerId ? { ...offer, active, updatedAt: new Date().toISOString() } : offer
        )
      }));
    } catch (e) {
      console.error(`Failed to toggle reward offer ${offerId}:`, e);
      throw e;
    }
  },

  deleteRewardOffer: async (offerId: string) => {
    try {
      const docRef = doc(db, 'reward_offers', offerId);
      await deleteDoc(docRef);
      set((state) => ({
        offers: state.offers.filter((offer) => offer.id !== offerId)
      }));
    } catch (e) {
      console.error(`Failed to delete reward offer ${offerId}:`, e);
      throw e;
    }
  },

  reorderRewardOffers: async (orderedOffers: RewardOffer[]) => {
    try {
      for (let i = 0; i < orderedOffers.length; i++) {
        const item = orderedOffers[i];
        const docRef = doc(db, 'reward_offers', item.id);
        await updateDoc(docRef, { order: i + 1, updatedAt: new Date().toISOString() });
      }
    } catch (e) {
      console.error("Failed to reorder reward offers:", e);
      throw e;
    }
  },

  placeRewardOrder: async (orderData: Partial<RewardOrder>) => {
    const currentUser = useAuthStore.getState().user;
    if (!currentUser) {
      return { success: false, message: 'Please log in to purchase reward coupons.' };
    }

    const orderId = `RWD-ORD-${Date.now()}`;
    const newOrder: RewardOrder = {
      id: orderId,
      userId: currentUser.uid,
      userName: currentUser.displayName || 'Customer',
      userEmail: currentUser.email || '',
      userPhone: currentUser.phone || '',
      couponId: orderData.couponId || '',
      brandName: orderData.brandName || 'Brand',
      brandLogo: orderData.brandLogo || '',
      productTitle: orderData.productTitle || '',
      productImage: orderData.productImage || '',
      couponTitle: orderData.couponTitle || '',
      discountType: orderData.discountType || 'flat',
      discountValue: orderData.discountValue || 0,
      amountPaid: orderData.amountPaid || 0,
      paymentMethod: orderData.paymentMethod || 'razorpay',
      paymentReference: orderData.paymentReference || '',
      paymentStatus: (orderData.paymentMethod === 'razorpay' || orderData.paymentReference) ? 'submitted' : 'pending',
      verificationStatus: 'pending',
      couponStatus: 'locked',
      validFrom: orderData.validFrom || new Date().toISOString(),
      expiryDate: orderData.expiryDate || new Date().toISOString(),
      brandWebsiteUrl: orderData.brandWebsiteUrl || '',
      createdAt: new Date().toISOString()
    };

    try {
      const orderRef = doc(db, 'reward_orders', orderId);
      await setDoc(orderRef, newOrder);

      // Auto-expire coupon on successful purchase (set remainingQuantity: 0 & active: false)
      if (orderData.couponId) {
        const coupon = get().offers.find(o => o.id === orderData.couponId);
        if (coupon) {
          const couponRef = doc(db, 'reward_offers', coupon.id);
          await updateDoc(couponRef, {
            remainingQuantity: 0,
            active: false,
            updatedAt: new Date().toISOString()
          });
        }
      }

      return { success: true, message: 'Reward order placed! Payment submitted for admin confirmation.', orderId };
    } catch (e) {
      console.error("Failed to place reward order:", e);
      return { success: false, message: 'Failed to submit reward order.' };
    }
  },

  confirmRewardOrderPayment: async (orderId: string) => {
    try {
      const orderRef = doc(db, 'reward_orders', orderId);
      const existing = get().rewardOrders.find(o => o.id === orderId);
      const coupon = get().offers.find(o => o.id === existing?.couponId);

      const unlockedCode = coupon?.code || existing?.unlockedCode || `REWARD-${Math.floor(100000 + Math.random() * 900000)}`;

      await updateDoc(orderRef, {
        paymentStatus: 'confirmed',
        verificationStatus: 'approved',
        couponStatus: 'unlocked',
        unlockedCode,
        unlockDate: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      return { success: true, message: `Payment confirmed! Coupon code unlocked for customer.` };
    } catch (e) {
      console.error("Failed to confirm reward order payment:", e);
      return { success: false, message: 'Failed to confirm payment.' };
    }
  },

  rejectRewardOrderPayment: async (orderId: string, notes?: string) => {
    try {
      const orderRef = doc(db, 'reward_orders', orderId);
      await updateDoc(orderRef, {
        paymentStatus: 'rejected',
        verificationStatus: 'rejected',
        notes: notes || 'Payment verification failed',
        updatedAt: new Date().toISOString()
      });
      return { success: true, message: 'Reward order payment rejected.' };
    } catch (e) {
      console.error("Failed to reject reward order payment:", e);
      return { success: false, message: 'Failed to reject payment.' };
    }
  },

  markRewardOrderUsed: async (orderId: string) => {
    try {
      const orderRef = doc(db, 'reward_orders', orderId);
      await updateDoc(orderRef, {
        couponStatus: 'used',
        updatedAt: new Date().toISOString()
      });
      return { success: true, message: 'Reward coupon marked as used.' };
    } catch (e) {
      console.error("Failed to mark reward order as used:", e);
      return { success: false, message: 'Failed to update status.' };
    }
  },

  claimVoucher: async (voucherId: string) => {
    const currentRewards = get().rewards;
    const currentUser = useAuthStore.getState().user;
    if (!currentRewards || !currentUser) {
      return { success: false, message: 'Please log in to claim reward vouchers.' };
    }

    const availableOffers = get().offers.length > 0 ? get().offers : DEFAULT_BRAND_COUPONS;
    const voucher = availableOffers.find(v => v.id === voucherId);
    if (!voucher) {
      return { success: false, message: 'Invalid reward voucher.' };
    }

    if (!voucher.active) {
      return { success: false, message: 'This reward offer is currently inactive.' };
    }

    if (currentRewards.pointsBalance < (voucher.pointsRequired || 100)) {
      return { success: false, message: `Insufficient points. You need ${(voucher.pointsRequired || 100) - currentRewards.pointsBalance} more points.` };
    }

    if (currentRewards.claimedVouchers?.includes(voucherId)) {
      return { success: false, message: 'Voucher code already claimed!' };
    }

    const updatedBalance = currentRewards.pointsBalance - (voucher.pointsRequired || 100);
    const updatedSpent = currentRewards.totalSpent + (voucher.pointsRequired || 100);
    const newTx: RewardTransaction = {
      id: `tx-${Date.now()}`,
      userId: currentUser.uid,
      title: `Claimed Voucher: ${voucher.code}`,
      type: 'spent',
      points: voucher.pointsRequired || 100,
      date: new Date().toISOString(),
      description: `Redeemed ${voucher.pointsRequired || 100} points for ${voucher.title}`
    };

    const updatedClaimed = [...(currentRewards.claimedVouchers || []), voucherId];
    const updatedTxs = [newTx, ...(currentRewards.transactions || [])];

    const docRef = doc(db, 'user_rewards', currentUser.uid);
    try {
      await updateDoc(docRef, {
        pointsBalance: updatedBalance,
        totalSpent: updatedSpent,
        claimedVouchers: updatedClaimed,
        transactions: updatedTxs
      });
      return { success: true, message: `Successfully claimed ${voucher.title}! Code: ${voucher.code}`, voucher };
    } catch (e) {
      console.error("Failed to claim voucher:", e);
      return { success: false, message: 'Failed to claim voucher due to network error.' };
    }
  },

  addPoints: async (points: number, title: string, description?: string) => {
    const currentRewards = get().rewards;
    const currentUser = useAuthStore.getState().user;
    if (!currentRewards || !currentUser) return;

    const updatedBalance = currentRewards.pointsBalance + points;
    const updatedEarned = currentRewards.totalEarned + points;
    const newTx: RewardTransaction = {
      id: `tx-${Date.now()}`,
      userId: currentUser.uid,
      title,
      type: 'earned',
      points,
      date: new Date().toISOString(),
      description
    };

    const updatedTxs = [newTx, ...(currentRewards.transactions || [])];
    const docRef = doc(db, 'user_rewards', currentUser.uid);

    try {
      await updateDoc(docRef, {
        pointsBalance: updatedBalance,
        totalEarned: updatedEarned,
        transactions: updatedTxs
      });
    } catch (e) {
      console.error("Failed to add reward points:", e);
    }
  }
}));

export * from "./services/cashbackStore";

export interface InventoryBrandSectionState {
  sections: InventoryBrandSection[];
  loading: boolean;
  initialized: boolean;
  initSections: () => () => void;
  addSection: (name: string) => Promise<InventoryBrandSection>;
  renameSection: (id: string, name: string) => Promise<void>;
  deleteSection: (id: string, allProducts: Product[], name?: string) => Promise<{ unassignedCount: number }>;
  assignProduct: (productId: string, sectionId: string | null) => Promise<void>;
  bulkAssignProducts: (productIds: string[], sectionId: string | null) => Promise<void>;
}

export const useInventoryBrandSectionStore = create<InventoryBrandSectionState>((set, get) => ({
  sections: DEFAULT_BRAND_SECTIONS
    .filter(s => !isBrandSectionDeleted(s))
    .map(s => ({ ...s, createdAt: '', updatedAt: '' })),
  loading: true,
  initialized: false,

  initSections: () => {
    // Seed default sections once if collection is empty
    seedInventoryBrandSectionsIfEmpty().catch(err => {
      console.warn('[useInventoryBrandSectionStore] seed error:', err);
    });

    const colRef = collection(db, INVENTORY_BRAND_SECTIONS_COLLECTION);
    const unsubscribe = onSnapshot(colRef, (snapshot) => {
      const metaDoc = snapshot.docs.find(d => d.id === '_deleted_metadata');
      if (metaDoc) {
        const remoteDeleted = (metaDoc.data()?.deletedIds as string[]) || [];
        remoteDeleted.forEach(id => recordDeletedBrandSectionId(id));
      }
      const deletedIds = getDeletedBrandSectionIds();

      if (!snapshot.empty) {
        const fetched = snapshot.docs
          .filter(d => d.id !== '_deleted_metadata' && !isBrandSectionDeleted({ id: d.id, name: (d.data() as any)?.name }, deletedIds))
          .map(docSnap => ({
            id: docSnap.id,
            ...docSnap.data()
          } as InventoryBrandSection));

        fetched.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || (a.createdAt || '').localeCompare(b.createdAt || ''));
        set({ sections: fetched, loading: false, initialized: true });
      } else {
        // Fallback to default sections if empty
        const defaultsWithDates = DEFAULT_BRAND_SECTIONS
          .filter(s => !isBrandSectionDeleted(s, deletedIds))
          .map(s => ({
            ...s,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          }));
        set({ sections: defaultsWithDates, loading: false, initialized: true });
      }
    }, (error) => {
      console.warn('[useInventoryBrandSectionStore] snapshot error:', error);
      handleFirestoreError(error, OperationType.LIST, INVENTORY_BRAND_SECTIONS_COLLECTION, false);
      const deletedIds = getDeletedBrandSectionIds();
      const defaultsWithDates = DEFAULT_BRAND_SECTIONS
        .filter(s => !isBrandSectionDeleted(s, deletedIds))
        .map(s => ({
          ...s,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }));
      set({ sections: defaultsWithDates, loading: false, initialized: true });
    });

    return unsubscribe;
  },

  addSection: async (name: string) => {
    const existing = get().sections;
    const newSection = await createInventoryBrandSection(name, existing);
    set(state => ({
      sections: [...state.sections, newSection].sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    }));
    return newSection;
  },

  renameSection: async (id: string, name: string) => {
    const existing = get().sections;
    await renameInventoryBrandSection(id, name, existing);
    set(state => ({
      sections: state.sections.map(s => s.id === id ? { ...s, name: name.trim(), updatedAt: new Date().toISOString() } : s)
    }));
  },

  deleteSection: async (id: string, allProducts: Product[], name?: string) => {
    // Record deleted ID and name immediately and optimistically remove from local state
    recordDeletedBrandSectionId(id, name);
    set(state => ({
      sections: state.sections.filter(s => !isBrandSectionDeleted(s))
    }));

    const result = await deleteInventoryBrandSection(id, allProducts, name);
    return result;
  },

  assignProduct: async (productId: string, sectionId: string | null) => {
    await assignProductToBrandSection(productId, sectionId);
  },

  bulkAssignProducts: async (productIds: string[], sectionId: string | null) => {
    await bulkAssignProductsToBrandSection(productIds, sectionId);
  }
}));




