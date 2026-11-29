import React, { useEffect, useState } from 'react';
import { useCartStore, useAuthStore } from '../../backend/store';
import { Trash2, Plus, Minus, ShoppingCart, ShoppingBag, ArrowRight, Heart, Truck, Zap, MapPin, Tag } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { getProductSlug } from '../../shared/utilities/slug';
import { getFormattedDeliveryDate } from '../../shared/utilities/dateUtils';
import { db, handleFirestoreError, OperationType } from '../../backend/firebase/firebase';
import { doc, updateDoc, arrayUnion, collection, query, where, onSnapshot, documentId } from 'firebase/firestore';
import { Product } from '../../shared/types';
import { getRewardProductIds, filterOutRewardProducts } from '../../shared/utilities/rewardUtils';
import ProductCard from '../components/ProductCard';
import LocationPickerModal from '../components/LocationPickerModal';
import { useLocationStore } from '../../shared/utilities/useLocationStore';
import { calculateShippingFee } from '../../shared/utilities/shippingUtils';
import RecentlyViewedTwoRowSection from '../../shared/components/RecentlyViewedTwoRowSection';
import TrendingProductsTwoRowSection from '../../shared/components/TrendingProductsTwoRowSection';
import MoreProductsForYouSection from '../../shared/components/MoreProductsForYouSection';
import { useNetworkStore } from '../../shared/utilities/networkStatus';
import { OfflineCartSection } from '../../shared/components/offline';
import toast from 'react-hot-toast';

function WishlistCartSection() {
  const { user } = useAuthStore();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  const wishlistKey = (user?.wishlist || []).join(',');

  useEffect(() => {
    if (!user?.wishlist || user.wishlist.length === 0) {
      setProducts([]);
      setLoading(false);
      return;
    }
    const targetIds = user.wishlist.slice(0, 8);
    const q = query(collection(db, 'products'), where(documentId(), 'in', targetIds));
    const unsubscribe = onSnapshot(q, async (snapshot) => {
      try {
        const rewardIds = await getRewardProductIds();
        const fetched = filterOutRewardProducts(
          snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Product)),
          rewardIds
        );
        setProducts(fetched);
      } catch (err) {
        console.error('Error processing wishlist:', err);
      } finally {
        setLoading(false);
      }
    }, (err) => {
      console.error('Error listening to wishlist:', err);
      setLoading(false);
    });
    return () => unsubscribe();
  }, [wishlistKey]);

  return (
    <div className="mt-8 py-4 border-t border-gray-200/60">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2 bg-rose-50 rounded-xl text-rose-500">
          <Heart className="w-5 h-5 fill-current" />
        </div>
        <div>
          <h3 className="text-xl font-black text-gray-900">Your Wishlist Products</h3>
          <p className="text-xs text-gray-500 font-medium">Products saved for later</p>
        </div>
      </div>
      {loading ? (
        <div className="flex overflow-x-auto gap-4 hide-scrollbar py-1 min-w-0 w-full">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="w-[170px] sm:w-[190px] shrink-0 bg-white rounded-2xl border border-gray-100 p-3 flex flex-col animate-pulse">
              <div className="w-full aspect-square bg-gray-100 rounded-xl mb-3" />
              <div className="h-4 bg-gray-100 rounded w-3/4 mb-2" />
              <div className="h-3 bg-gray-100 rounded w-1/2 mb-3" />
              <div className="h-5 bg-gray-100 rounded w-1/3 mt-auto" />
            </div>
          ))}
        </div>
      ) : products.length === 0 ? (
        <p className="text-xs text-gray-400 font-medium py-4 text-center">No wishlist products saved yet.</p>
      ) : (
        <div className="flex overflow-x-auto gap-4 hide-scrollbar scroll-smooth snap-x py-1 min-w-0 w-full">
          {products.map(product => (
            <div key={product.id} className="w-[170px] sm:w-[190px] shrink-0 snap-start flex flex-col">
              <ProductCard product={product} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Cart() {
  const { items, removeItem, updateQuantity, total } = useCartStore();
  const { user } = useAuthStore();
  const { selectedAddress } = useLocationStore();
  const [showLocationModal, setShowLocationModal] = useState(false);
  const { isOnline } = useNetworkStore();
  const navigate = useNavigate();
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);

  const handleApplyCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) {
      toast.warning('Please enter a coupon code.');
      return;
    }
    const validCodes = ['VIBA10', 'WELCOME10', 'SAVE50', 'FESTIVE20', 'DEAL259'];
    if (validCodes.includes(code)) {
      setAppliedCoupon(code);
      setCouponInput('');
      toast.success('Coupon applied successfully.');
    } else {
      toast.error('This coupon is not valid for the selected products.');
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    toast.success('Coupon removed successfully.');
  };

  const handleMoveToWishlist = async (productId: string, variantId?: string) => {
    if (!user) {
      toast.warning('Please login to move item to wishlist');
      return;
    }
    try {
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, {
        wishlist: arrayUnion(productId)
      });
      removeItem(productId, variantId);
      toast.success('Product added to your wishlist.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleBuyNow = (productId: string, variantId?: string) => {
    if (!isOnline) {
      toast.warning("No internet connection. Check your network.");
      return;
    }
    navigate('/checkout');
  };

  const subtotal = total();
  const totalMRP = items.reduce((acc, item) => {
    const variant = item.variantId ? item.product.variants?.find(v => v.id === item.variantId) : null;
    const origPrice = variant?.mrp || item.product.mrp || item.product.price || item.product.discountPrice || 0;
    return acc + origPrice * item.quantity;
  }, 0);
  const discount = Math.max(0, totalMRP - subtotal);
  const shipping = calculateShippingFee(items, subtotal);
  const grandTotal = subtotal + shipping;

  return (
    <div className="bg-gray-50 min-h-screen py-12 px-4">
      <div className="max-w-7xl mx-auto space-y-8">

        {/* Offline Cart Banner when offline */}
        {!isOnline && <OfflineCartSection />}

        {/* Cart Top Section */}
        {items.length === 0 ? (
          <div className="bg-white p-12 rounded-3xl shadow-xl text-center max-w-md mx-auto border border-gray-100">
            <div className="bg-blue-50 w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6">
              <ShoppingCart className="w-10 h-10 text-primary" />
            </div>
            <h2 className="text-3xl font-black text-gray-900 mb-2">Your cart is empty</h2>
            <p className="text-gray-500 mb-8 font-medium">Looks like you haven't added anything to your cart yet. Let's find something amazing for you!</p>
            <Link to="/products" className="inline-block bg-primary text-white px-8 py-4 rounded-xl font-bold hover:bg-primary-hover transition-all shadow-lg shadow-blue-100">
              Start Shopping
            </Link>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row gap-8">
            {/* Cart Items List */}
            <div className="flex-1 space-y-6">
              {/* Selected Delivery Address */}
              <div className="py-3 flex items-center justify-between gap-4 border-b border-gray-200/60 pb-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl shrink-0">
                    <MapPin className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase text-gray-400 tracking-wider">Delivery Address</span>
                      {selectedAddress?.label && (
                        <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full uppercase border border-emerald-100">
                          {selectedAddress.label}
                        </span>
                      )}
                    </div>
                    {selectedAddress ? (
                      <p className="text-sm font-bold text-gray-800 mt-0.5 truncate">
                        {selectedAddress.fullName ? `${selectedAddress.fullName} — ` : ''}
                        {selectedAddress.house ? `${selectedAddress.house}, ` : ''}
                        {selectedAddress.street || ''}
                        {selectedAddress.city ? `, ${selectedAddress.city}` : ''}
                        {selectedAddress.zip ? ` (${selectedAddress.zip})` : ''}
                      </p>
                    ) : (
                      <p className="text-sm font-medium text-gray-500 mt-0.5">No delivery address selected</p>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => setShowLocationModal(true)}
                  className="px-4 py-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-xl text-xs font-black uppercase tracking-wider transition-colors shrink-0 border border-emerald-200"
                >
                  Change Address
                </button>
              </div>

              <div className="py-4">
                <h2 className="text-2xl font-black text-gray-900 mb-6">Shopping Cart ({items.length})</h2>
                <div className="divide-y divide-gray-100 font-medium">
                  {items.map((item) => {
                    const deliveryText = getFormattedDeliveryDate(item.product);
                    const variant = item.variantId ? item.product.variants?.find(v => v.id === item.variantId) : null;
                    const itemImage = variant?.image || variant?.images?.[0] || item.product.images[0] || 'https://via.placeholder.com/150';

                    return (
                      <div key={`${item.productId}-${item.variantId || 'default'}`} className="py-6 flex flex-col sm:flex-row gap-4 sm:gap-6">
                        <div className="w-24 h-24 sm:w-32 sm:h-32 flex-shrink-0 bg-white rounded-xl p-1.5 flex items-center justify-center border border-gray-100">
                          <img src={itemImage} alt={item.product.name} className="w-full h-full object-contain bg-white" />
                        </div>
                        <div className="flex-1 flex flex-col min-w-0">
                          <div className="flex justify-between items-start gap-2">
                            <div className="min-w-0">
                              <Link to={`/products/${getProductSlug(item.product)}`} className="text-base sm:text-lg font-bold text-gray-800 hover:text-primary transition-colors line-clamp-2 sm:line-clamp-1">
                                {item.product.name}
                              </Link>
                              <p className="text-[10px] sm:text-xs text-gray-400 mt-1 uppercase tracking-wider font-bold">Official Store</p>
                              {variant && (
                                <p className="text-[10px] sm:text-xs text-primary mt-1 font-bold">
                                  {variant.name || (variant.attributes ? Object.values(variant.attributes).join(' / ') : item.variantId)}
                                </p>
                              )}

                              {/* Requirement 2: Dynamic Delivery Date */}
                              <div className="mt-2 flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-lg w-fit border border-emerald-100">
                                <Truck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{deliveryText}</span>
                              </div>
                            </div>

                            <div className="text-right">
                              {(() => {
                                const basePrice = (variant?.price && variant.price > 0)
                                  ? variant.price
                                  : (item.product.discountPrice || item.product.price);
                                const itemPrice = (variant?.price && variant.price > 0)
                                  ? variant.price
                                  : (basePrice + (variant?.extraPrice || 0));
                                const mrp = variant?.mrp || item.product.mrp || item.product.price;
                                const savings = Math.max(0, (mrp - itemPrice) * item.quantity);
                                return (
                                  <>
                                    <p className="text-lg sm:text-xl font-black text-gray-900">₹{(itemPrice * item.quantity).toLocaleString()}</p>
                                    {savings > 0 && <p className="text-[10px] sm:text-xs text-green-600 font-black">SAVE ₹{savings.toLocaleString()}</p>}
                                  </>
                                );
                              })()}
                            </div>
                          </div>

                          <div className="mt-4 flex items-center justify-between flex-wrap gap-4 pt-3 border-t border-gray-50">
                            {/* Quantity Selector */}
                            <div className="flex items-center gap-3 sm:gap-4 bg-gray-50 px-2 py-1 sm:px-3 sm:py-1.5 rounded-xl border border-gray-100">
                              <button
                                onClick={() => {
                                  updateQuantity(item.productId, Math.max(1, item.quantity - 1), item.variantId);
                                  toast.success('Cart updated successfully.');
                                }}
                                className="text-gray-500 hover:text-primary p-1.5 touch-target transition-colors"
                                aria-label="Decrease quantity"
                              >
                                <Minus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                              </button>
                              <span className="text-xs sm:text-sm font-black w-4 text-center">{item.quantity}</span>
                              <button
                                onClick={() => {
                                  const product = item.product;
                                  const variant = item.variantId ? product.variants?.find(v => v.id === item.variantId) : null;
                                  const maxStock = variant ? (variant.stock ?? 0) : (product.stock ?? 0);
                                  if (maxStock > 0 && item.quantity >= maxStock) {
                                    toast.warning(`Maximum available stock reached (${maxStock})`);
                                    return;
                                  }
                                  updateQuantity(item.productId, item.quantity + 1, item.variantId);
                                  toast.success('Cart updated successfully.');
                                }}
                                className="text-gray-500 hover:text-primary p-1.5 touch-target transition-colors"
                                aria-label="Increase quantity"
                              >
                                <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                              </button>
                            </div>

                            {/* Requirement 2: Cart Product Independent Action Buttons */}
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                onClick={() => handleMoveToWishlist(item.productId, item.variantId)}
                                className="px-3 py-1.5 bg-rose-50 text-rose-700 hover:bg-rose-100 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 border border-rose-100"
                              >
                                <Heart className="w-3.5 h-3.5 text-rose-500" /> Move to Wishlist
                              </button>

                              <button
                                onClick={() => handleBuyNow(item.productId, item.variantId)}
                                className="px-3 py-1.5 bg-emerald-600 text-white hover:bg-emerald-700 rounded-xl text-xs font-black uppercase tracking-wider transition-colors flex items-center gap-1.5 shadow-sm"
                              >
                                <Zap className="w-3.5 h-3.5" /> Buy Now
                              </button>

                              <button
                                onClick={() => { removeItem(item.productId, item.variantId); toast.success("Product removed from cart."); }}
                                className="px-3 py-1.5 bg-gray-100 text-gray-600 hover:bg-rose-50 hover:text-rose-600 rounded-xl text-xs font-bold transition-colors flex items-center gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" /> Remove
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="py-4 border-t border-gray-200/60 flex items-center justify-between">
                <div className="flex items-center gap-4 text-gray-600">
                  <ShoppingBag className="w-6 h-6" />
                  <p className="font-medium">Add more items to unlock free gifts! 🎁</p>
                </div>
                <Link to="/products" className="text-primary font-bold text-sm hover:underline">Continue Shopping</Link>
              </div>
            </div>

            {/* Order Summary */}
            <div className="w-full lg:w-96 space-y-6">
              <div className="py-4 sticky top-24 space-y-4">
                {/* Apply Coupon Box */}
                <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5 text-primary" /> Apply Coupon
                    </span>
                  </div>
                  {appliedCoupon ? (
                    <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl text-xs">
                      <span className="font-bold text-emerald-800">Coupon "{appliedCoupon}" applied</span>
                      <button onClick={handleRemoveCoupon} className="text-rose-600 font-bold hover:underline cursor-pointer">Remove</button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Enter coupon code"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value)}
                        className="flex-1 px-3 py-2 text-xs border border-gray-200 rounded-xl focus:border-primary outline-none uppercase font-semibold"
                      />
                      <button
                        onClick={handleApplyCoupon}
                        className="px-4 py-2 bg-gray-900 text-white rounded-xl text-xs font-bold hover:bg-black transition-colors cursor-pointer"
                      >
                        Apply
                      </button>
                    </div>
                  )}
                </div>

                <h3 className="text-xl font-black text-gray-900 mb-6">Price Details</h3>
                <div className="space-y-4 text-sm font-medium border-b border-gray-100 pb-6 mb-6">
                  <div className="flex justify-between text-gray-600">
                    <span>Total MRP ({items.length} items)</span>
                    <span className="text-gray-900 font-bold">₹{totalMRP.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-emerald-600">
                    <span>Discount</span>
                    <span className="font-bold">{discount > 0 ? `- ₹${discount.toLocaleString()}` : '₹0'}</span>
                  </div>
                  <div className="flex justify-between text-gray-700">
                    <span>After Discount</span>
                    <span className="font-bold text-gray-900">₹{subtotal.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-gray-600">
                    <span>Delivery Charges</span>
                    <span className={shipping === 0 ? 'text-emerald-600 font-bold' : 'text-gray-900 font-bold'}>
                      {shipping === 0 ? 'FREE' : `₹${shipping}`}
                    </span>
                  </div>
                </div>
                <div className="flex justify-between text-xl font-black text-gray-900 mb-8 px-1">
                  <span>Total Price</span>
                  <span>₹{grandTotal.toLocaleString()}</span>
                </div>
                {!isOnline ? (
                  <button
                    disabled
                    className="w-full touch-target min-h-[44px] bg-gray-200 text-gray-500 py-4 rounded-2xl font-bold text-center flex items-center justify-center gap-2 cursor-not-allowed uppercase tracking-wider text-xs sm:text-sm"
                  >
                    <span>Offline • Reconnect to Place Order</span>
                  </button>
                ) : (
                  <Link to="/checkout" className="w-full touch-target min-h-[44px] bg-primary text-white py-5 rounded-2xl font-black text-center flex items-center justify-center gap-2 hover:bg-primary-hover shadow-lg shadow-blue-100 transition-all uppercase tracking-widest">
                    Place Order <ArrowRight className="w-5 h-5" />
                  </Link>
                )}
                <p className="mt-4 text-[10px] text-gray-400 text-center font-bold uppercase tracking-widest leading-relaxed">
                  Secure SSL Encrypted Payment <br /> 100% Buyer Protection Guaranteed
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Recently Viewed (Scrollable, Two-Row Section on Cart Page without visible scrollbars) */}
        <RecentlyViewedTwoRowSection />

        {/* Requirement 1: Your Wishlist Products Section */}
        <WishlistCartSection />

        {/* Trending Products (Scrollable, Two-Row Section on every page without visible scrollbars) */}
        <TrendingProductsTwoRowSection />

        {/* More Products for You (LAST SECTION ON EVERY PAGE) */}
        <MoreProductsForYouSection />

        <LocationPickerModal
          isOpen={showLocationModal}
          onClose={() => setShowLocationModal(false)}
        />
      </div>
    </div>
  );
}
