import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  User, Package, MapPin, Settings, Heart, Bell,
  CreditCard, ChevronRight, LogOut, Edit2, CheckCircle2,
  Clock, ShieldCheck, Mail, Phone, Trash2, Plus, LayoutDashboard, Truck, FileText, Gift, Star, Headphones, Wallet, Globe
} from 'lucide-react';
import { useLanguage } from '../../shared/translations/LanguageContext';
import InvoiceModal from '../components/InvoiceModal';
import ReviewModal from '../../shared/components/ReviewModal';
import { formatDeliveredDate } from '../../shared/utilities/dateUtils';
import { useAuthStore, useSettingsStore } from '../../backend/store';
import { db, auth, storage, handleFirestoreError, OperationType } from '../../backend/firebase/firebase';
import { ref, uploadString, getDownloadURL } from 'firebase/storage';
import {
  getAuth,
  sendPasswordResetEmail
} from 'firebase/auth';
import {
  collection, query, where, getDocs, orderBy,
  updateDoc, doc, onSnapshot, deleteDoc, arrayUnion, arrayRemove
} from 'firebase/firestore';
import { Order, Address, UserProfile, WaitlistItem, Product } from '../../shared/types';
import { lookupZipcode } from '../../backend/services/zipcode';
import { uploadImageFileToStorage } from '../../shared/utilities/cdnImageUtils';
import toast from 'react-hot-toast';
import { Link, useNavigate } from 'react-router-dom';
import { getProductSlug } from '../../shared/utilities/slug';
import CustomerNotificationPreferencesModal from '../../shared/components/CustomerNotificationPreferencesModal';
import Logo from '../components/Logo';

export default function Profile() {
  const { user, setUser } = useAuthStore();
  const { settings } = useSettingsStore();
  const { language, openLanguageModal, languages, strings: siteStrings } = useLanguage();
  const currentLangOption = languages.find((l) => l.code === language) || languages[0];
  const [activeTab, setActiveTab] = useState<'overview' | 'orders' | 'addresses' | 'waitlist' | 'wishlist' | 'settings' | null>(null);
  const [showPreferencesModal, setShowPreferencesModal] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);

  const isOrderEligibleForReturn = (order: Order) => {
    if (order.status !== 'delivered') return false;
    const windowDays = settings?.returnWindowDays ?? 7;
    const deliveredStatus = order.statusHistory?.find(s => s.status === 'delivered');
    const deliveryDateStr = order.deliveryDate || deliveredStatus?.timestamp || order.createdAt;
    const deliveryTime = new Date(deliveryDateStr).getTime();
    const windowMs = windowDays * 24 * 60 * 60 * 1000;
    return (Date.now() - deliveryTime) <= windowMs;
  };
  const [waitlist, setWaitlist] = useState<(WaitlistItem & { product?: Product })[]>([]);
  const [wishlistProducts, setWishlistProducts] = useState<Product[]>([]);
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editedName, setEditedName] = useState(user?.displayName || '');
  const [editedPhone, setEditedPhone] = useState(user?.phone || '');
  const [showAddressModal, setShowAddressModal] = useState(false);
  const [editingAddressIndex, setEditingAddressIndex] = useState<number | null>(null);
  const [newAddress, setNewAddress] = useState<Address>({
    fullName: user?.displayName || '',
    phone: user?.phone || '',
    house: '',
    street: '',
    landmark: '',
    city: '',
    state: '',
    zip: '',
    country: 'India',
    label: 'Home'
  });
  const navigate = useNavigate();

  const [cancellationRequests, setCancellationRequests] = useState<Record<string, any>>({});
  const [returnRequests, setReturnRequests] = useState<Record<string, any>>({});
  const [refundRequests, setRefundRequests] = useState<Record<string, any>>({});
  const [allRequests, setAllRequests] = useState<any[]>([]);
  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundReason, setRefundReason] = useState('Order Cancelled/Returned');
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [returnReason, setReturnReason] = useState('Wrong Product Received');
  const [returnComments, setReturnComments] = useState('');
  const [returnImages, setReturnImages] = useState<string[]>([]);
  const [selectedReturnProducts, setSelectedReturnProducts] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [invoiceModalOrder, setInvoiceModalOrder] = useState<Order | null>(null);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [selectedReviewOrder, setSelectedReviewOrder] = useState<Order | null>(null);

  const handlePasswordReset = async () => {
    if (!user?.email) return;
    try {
      await sendPasswordResetEmail(auth, user.email);
      toast.success('Password changed successfully.');
    } catch (err) {
      toast.error('Failed to send reset email');
    }
  };

  const handleSaveAddress = async () => {
    if (!user) return;
    if (!newAddress.fullName || newAddress.fullName.trim() === "") {
      toast.warning('Please complete your profile information.');
      return;
    }
    if (!newAddress.phone || newAddress.phone.trim().length < 7) {
      toast.warning('Please enter a valid mobile number.');
      return;
    }
    if (!newAddress.house || !newAddress.street || !newAddress.city || !newAddress.state || !newAddress.zip) {
      toast.warning('Please enter your complete address.');
      return;
    }
    try {
      const userRef = doc(db, 'users', user.uid);
      let updatedAddresses = [...(user.addresses || [])];

      if (editingAddressIndex !== null) {
        updatedAddresses[editingAddressIndex] = newAddress;
      } else {
        updatedAddresses.push(newAddress);
      }

      await updateDoc(userRef, {
        addresses: updatedAddresses,
        // If it's the first address, also set it as default
        ...(!user.address ? { address: newAddress } : {})
      });

      setUser({ ...user, addresses: updatedAddresses, ...(!user.address ? { address: newAddress } : {}) });
      setShowAddressModal(false);
      setEditingAddressIndex(null);
      setNewAddress({
        fullName: user?.displayName || '',
        phone: user?.phone || '',
        house: '',
        street: '',
        landmark: '',
        city: '',
        state: '',
        zip: '',
        country: 'India',
        label: 'Home'
      });
      toast.success(editingAddressIndex !== null ? 'Address updated successfully.' : 'Address saved successfully.');
    } catch (err) {
      toast.error('Unable to save your address.');
    }
  };

  const handleRemoveAddress = async (index: number) => {
    if (!user || !user.addresses) return;
    try {
      const userRef = doc(db, 'users', user.uid);
      const updatedAddresses = user.addresses.filter((_, i) => i !== index);
      await updateDoc(userRef, {
        addresses: updatedAddresses
      });
      setUser({ ...user, addresses: updatedAddresses });
      toast.success('Address deleted successfully.');
    } catch (err) {
      toast.error('Unable to save your address.');
    }
  };

  const handleSetDefaultAddress = async (address: Address) => {
    if (!user) return;
    try {
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, {
        address: address
      });
      setUser({ ...user, address: address });
      toast.success('Address updated successfully.');
    } catch (err) {
      toast.error('Failed to set default address');
    }
  };

  useEffect(() => {
    // Read tab from query parameter
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab && ['overview', 'orders', 'requests', 'addresses', 'waitlist', 'wishlist', 'settings'].includes(tab)) {
      setActiveTab(tab as any);
    }
    const editProfile = params.get('edit');
    if (editProfile === 'true') {
      setIsEditingProfile(true);
    }
  }, [window.location.search]);

  useEffect(() => {
    if (!user) return;

    // Fetch Orders
    const ordersQuery = query(
      collection(db, 'orders'),
      where('customerId', '==', user.uid),
      orderBy('createdAt', 'desc')
    );
    const unsubOrders = onSnapshot(ordersQuery, (snapshot) => {
      setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'orders', false);
    });

    // Fetch All Requests (Cancellation, Return, Refund)
    const cancelQuery = query(collection(db, 'cancellation_requests'), where('contactEmail', '==', (user.email || '').toLowerCase()));
    const returnQuery = query(collection(db, 'return_requests'), where('contactEmail', '==', (user.email || '').toLowerCase()));
    const refundQuery = query(collection(db, 'refund_requests'), where('contactEmail', '==', (user.email || '').toLowerCase()));

    let cancellationsList: any[] = [];
    let returnsList: any[] = [];
    let refundsList: any[] = [];

    const mergeAndSortRequests = () => {
      const cancellationsData: Record<string, any> = {};
      const returnsData: Record<string, any> = {};
      const refundsData: Record<string, any> = {};
      const list: any[] = [];

      cancellationsList.forEach(req => {
        cancellationsData[req.customOrderId || req.orderId] = req;
        list.push({ ...req, type: 'cancellation' });
      });

      returnsList.forEach(req => {
        returnsData[req.customOrderId || req.orderId] = req;
        list.push({ ...req, type: 'return' });
      });

      refundsList.forEach(req => {
        refundsData[req.customOrderId || req.orderId] = req;
        list.push({ ...req, type: 'refund' });
      });

      list.sort((a, b) => {
        const dateA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt || a.createdDate || 0).getTime();
        const dateB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt || b.createdDate || 0).getTime();
        return dateB - dateA;
      });

      setCancellationRequests(cancellationsData);
      setReturnRequests(returnsData);
      setRefundRequests(refundsData);
      setAllRequests(list);
    };

    const unsubCancel = onSnapshot(cancelQuery, (snapshot) => {
      cancellationsList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      mergeAndSortRequests();
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'cancellation_requests', false);
    });

    const unsubReturn = onSnapshot(returnQuery, (snapshot) => {
      returnsList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      mergeAndSortRequests();
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'return_requests', false);
    });

    const unsubRefund = onSnapshot(refundQuery, (snapshot) => {
      refundsList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      mergeAndSortRequests();
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'refund_requests', false);
    });

    // Fetch Waitlist with product details
    const waitlistQuery = query(
      collection(db, 'waitlist'),
      where('userId', '==', user.uid),
      where('status', '==', 'pending')
    );
    const unsubWaitlist = onSnapshot(waitlistQuery, async (snapshot) => {
      const waitlistData = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as WaitlistItem));

      const enrichedWaitlist = await Promise.all(waitlistData.map(async (item) => {
        try {
          const prodSnap = await getDocs(query(collection(db, 'products'), where('id', '==', item.productId)));
          const product = prodSnap.docs[0]?.data() as Product;
          return { ...item, product };
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, 'products', false);
          return item;
        }
      }));

      setWaitlist(enrichedWaitlist);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'waitlist', false);
    });

    // Fetch Wishlist products
    const unsubProfile = onSnapshot(doc(db, 'users', user.uid), async (snapshot) => {
      const data = snapshot.data() as UserProfile;
      const validWishlist = Array.from(new Set(data?.wishlist?.filter(id => id && String(id).trim() !== '') || []));
      if (validWishlist.length > 0) {
        try {
          const chunks: string[][] = [];
          for (let i = 0; i < validWishlist.length; i += 30) {
            chunks.push(validWishlist.slice(i, i + 30));
          }
          const snaps = await Promise.all(
            chunks.map(chunk => getDocs(query(collection(db, 'products'), where('id', 'in', chunk))))
          );
          setWishlistProducts(snaps.flatMap(s => s.docs.map(d => ({ id: d.id, ...d.data() } as Product))));
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, 'products', false);
          setWishlistProducts([]);
        }
      } else {
        setWishlistProducts([]);
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, `users/${user.uid}`, false);
    });

    return () => {
      unsubOrders();
      unsubCancel();
      unsubReturn();
      unsubRefund();
      unsubWaitlist();
      unsubProfile();
    };
  }, [user?.uid, user?.email]);

  if (!user) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4">
        <User className="w-16 h-16 text-gray-200" />
        <h2 className="text-xl font-bold text-gray-900">Please login to view your profile</h2>
        <Link to="/login" className="bg-primary text-white px-8 py-3 rounded-2xl font-bold hover:bg-primary-hover shadow-xl shadow-primary/20">
          Sign In
        </Link>
      </div>
    );
  }

  const handleUpdateProfile = async () => {
    try {
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, {
        displayName: editedName,
        phone: editedPhone
      });
      setUser({ ...user, displayName: editedName, phone: editedPhone });
      setIsEditingProfile(false);
      toast.success('Profile updated successfully.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`, false);
      toast.error('Profile update failed.');
    }
  };

  const handleRemoveFromWaitlist = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'waitlist', id));
      toast.success('Removed from waitlist');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `waitlist/${id}`, false);
      toast.error('Failed to remove');
    }
  };

  const handleLogout = async () => {
    await auth.signOut();
    toast.success('You have logged out successfully.');
    navigate('/');
  };

  const handleCancelOrder = async () => {
    if (!selectedOrderId || !cancelReason) return;
    setIsSubmitting(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const response = await fetch('/api/orders/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ customOrderId: selectedOrderId, contactEmail: user.email, reason: cancelReason })
      });
      let data;
      try {
        const text = await response.text();
        try {
          data = JSON.parse(text);
        } catch (e) {
          throw new Error(`Server returned non-JSON (${response.status}): ${text.substring(0, 100)}`);
        }
      } catch (e: any) {
        throw new Error(e.message || 'An unexpected error occurred while communicating with the server. Please try again later.');
      }
      if (data.success) {
        toast.success(data.message || 'Order cancelled successfully.');
        setShowCancelModal(false);

        setSelectedOrderId(null);
        setCancelReason('');
      } else {
        toast.error(data.error || 'Order cancellation failed.');
      }
    } catch (err: any) {
      toast.error(err.message || 'An error occurred during cancellation');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestReturn = async () => {
    if (!selectedOrderId || !returnReason || returnImages.length === 0 || selectedReturnProducts.length === 0) {
      toast.error('Please fill all required fields, select items, and upload at least one image');
      return;
    }
    setIsSubmitting(true);
    try {
      const uploadedImageUrls = await Promise.all(
        returnImages.map(async (imgBase64, index) => {
          return await uploadImageFileToStorage(imgBase64, {
            folder: 'general',
            entityName: `return-${selectedOrderId}-${index + 1}`
          });
        })
      );

      const idToken = await auth.currentUser?.getIdToken();
      const response = await fetch('/api/returns/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          customOrderId: selectedOrderId,
          contactEmail: user.email,
          productIds: selectedReturnProducts,
          reason: returnReason,
          comments: returnComments,
          images: uploadedImageUrls
        })
      });
      let data;
      try {
        const text = await response.text();
        try {
          data = JSON.parse(text);
        } catch (e) {
          throw new Error(`Server returned non-JSON (${response.status}): ${text.substring(0, 100)}`);
        }
      } catch (e: any) {
        throw new Error(e.message || 'An unexpected error occurred while communicating with the server. Please try again later.');
      }
      if (data.success) {
        toast.success(data.message || 'Return request submitted successfully.');
        setShowReturnModal(false);
        setSelectedOrderId(null);
        setReturnReason('Wrong Product Received');
        setReturnComments('');
        setReturnImages([]);
        setSelectedReturnProducts([]);
      } else {
        toast.error(data.error || 'Failed to request return');
      }
    } catch (err: any) {
      toast.error(err.message || 'An error occurred during return request');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestRefund = async () => {
    if (!selectedOrderId || !refundReason) {
      toast.error('Please fill required fields');
      return;
    }
    setIsSubmitting(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const response = await fetch('/api/refunds/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          customOrderId: selectedOrderId,
          contactEmail: user.email,
          reason: refundReason
        })
      });
      let data;
      try {
        const text = await response.text();
        try {
          data = JSON.parse(text);
        } catch (e) {
          throw new Error(`Server returned non-JSON (${response.status}): ${text.substring(0, 100)}`);
        }
      } catch (e: any) {
        throw new Error(e.message || 'An unexpected error occurred while communicating with the server. Please try again later.');
      }
      if (data.success) {
        toast.success(data.message || 'Refund processed successfully.');
        setShowRefundModal(false);
        setSelectedOrderId(null);
        setRefundReason('');
      } else {
        toast.error(data.error || 'Failed to request refund');
      }
    } catch (err: any) {
      toast.error(err.message || 'An error occurred during refund request');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 10 * 1024 * 1024) {
        toast.error('File size exceeds 10 MB limit');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setReturnImages(prev => [...prev, reader.result as string]);
      };
      reader.readAsDataURL(file);
    }
  };

  const removeImage = (index: number) => {
    setReturnImages(prev => prev.filter((_, i) => i !== index));
  };

  const menuItems = [
    { id: 'overview', label: 'Overview', icon: User },
    { id: 'cashback', label: 'Monthly Cashback', icon: Wallet, path: '/cashback' },
    { id: 'orders', label: 'My Orders', icon: Package },
    { id: 'rewards', label: 'ViBa Rewards', icon: Gift, path: '/rewards' },
    { id: 'wishlist', label: 'Wishlist', icon: Heart },
    { id: 'addresses', label: 'Addresses', icon: MapPin },
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'language', label: 'Change Language', icon: Globe, action: () => openLanguageModal(), badge: currentLangOption.nativeName },
    { id: 'terms-faq', label: 'Terms & FAQs', icon: FileText, path: '/faq' },
    { id: 'privacy-security', label: 'Privacy & Security', icon: ShieldCheck, path: '/privacy' },
    { id: 'contact-us', label: 'Contact Us (Help)', icon: Headphones, path: '/contact' },
  ];

  return (
    <div className="min-h-screen bg-gray-50/50 pt-10 pb-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">

          {/* Sidebar */}
          <div className="lg:col-span-3 space-y-4">
            <div className="bg-white rounded-3xl p-6 border border-gray-100 shadow-sm overflow-hidden relative">
              <div className="absolute top-0 right-0 w-32 h-32 bg-primary/5 rounded-full -mr-16 -mt-16 blur-3xl" />
              <div className="flex flex-col items-center text-center relative">
                <div className="w-24 h-24 rounded-full bg-primary/10 p-1 mb-4 relative group">
                  <div className="w-full h-full rounded-full bg-blue-500 flex items-center justify-center text-white text-3xl font-black shadow-inner">
                    {user.displayName?.charAt(0).toUpperCase()}
                  </div>
                  <button aria-label="Edit Profile Avatar" className="absolute bottom-0 right-0 p-3 bg-white rounded-full shadow-lg border border-gray-100 text-gray-400 hover:text-primary transition-colors touch-target min-h-[44px] min-w-[44px] flex items-center justify-center">
                    <Edit2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-black text-gray-900 tracking-tight">{user.displayName}</h3>
                  {user.isVerified && (
                    <span className="bg-green-100 text-green-700 text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-widest flex items-center gap-1 shadow-sm">
                      <ShieldCheck className="w-3 h-3" />
                      Verified
                    </span>
                  )}
                </div>
                <p className="text-xs font-medium text-gray-400 mt-1 uppercase tracking-widest">{user.role}</p>
              </div>

              <div className="mt-8 space-y-1">
                {menuItems.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => (item as any).action ? (item as any).action() : item.path ? navigate(item.path) : setActiveTab(item.id as any)}
                    className={`w-full touch-target min-h-[44px] flex items-center gap-3 px-4 py-3 rounded-2xl text-sm font-bold transition-all ${activeTab === item.id
                      ? 'bg-primary text-white shadow-xl shadow-primary/20 scale-[1.02]'
                      : 'text-gray-500 hover:bg-gray-50 hover:text-gray-900'
                      }`}
                  >
                    <item.icon className="w-5 h-5 shrink-0" />
                    <span>{item.label}</span>
                    {(item as any).badge && (
                      <span className="ml-auto text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                        {(item as any).badge}
                      </span>
                    )}
                    {activeTab === item.id && <ChevronRight className="w-4 h-4 ml-auto" />}
                  </button>
                ))}
                <button
                  onClick={handleLogout}
                  className="w-full touch-target min-h-[44px] flex items-center gap-3 px-4 py-3 rounded-2xl text-sm font-bold text-red-500 hover:bg-red-50 transition-all mt-4"
                >
                  <LogOut className="w-5 h-5" />
                  Logout
                </button>
              </div>
            </div>

            <div className="bg-gray-900 rounded-3xl p-6 text-white overflow-hidden relative group">
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-12 -mt-12 transition-transform duration-500 group-hover:scale-150" />
              <ShieldCheck className="w-8 h-8 text-blue-400 mb-4" />
              <p className="text-sm font-bold opacity-80 leading-relaxed">Your data is secured with ViBa Mart Vault protection.</p>
              <button className="mt-4 text-[10px] font-black uppercase tracking-widest text-blue-400 hover:underline">Learn More</button>
            </div>
          </div>

          {/* Main Content */}
          <div className="lg:col-span-9 space-y-6">
            {/* 3 Equal-Sized Cards (VIBA, Deal 259, REWARDS) */}
            <div className="grid grid-cols-3 gap-4 w-full min-w-0">
              {/* Card 1: VIBA MART */}
              <motion.div
                whileTap={{ scale: 0.97 }}
                whileHover={{ scale: 1.01 }}
                onClick={() => navigate('/')}
                className="w-full bg-gradient-to-r from-emerald-500 via-emerald-500 to-yellow-500 rounded-2xl p-3 shadow-md shadow-emerald-400/5 text-white flex flex-col items-center justify-center gap-1 cursor-pointer transition-transform overflow-hidden min-w-0 text-center h-16 sm:h-20"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center shrink-0">
                  <Logo iconOnly className="scale-75 sm:scale-85" />
                </div>
                <span style={{ fontStyle: 'italic' }} className="text-xs sm:text-sm font-black tracking-wider text-gray-900 italic text-center truncate max-w-full leading-none">
                  ViBa Mart
                </span>
              </motion.div>

              {/* Card 2: Deal 259 */}
              <motion.div
                whileTap={{ scale: 0.97 }}
                whileHover={{ scale: 1.01 }}
                onClick={() => navigate('/deal259')}
                className="w-full bg-white rounded-2xl p-3 shadow-sm flex flex-col items-center justify-center gap-1 cursor-pointer transition-transform overflow-hidden min-w-0 text-center h-16 sm:h-20 hover:shadow-md"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center shrink-0">
                  <svg
                    className="w-full h-full shrink-0 drop-shadow-xs"
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <defs>
                      <linearGradient id="deal259GradProfile" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#EF4444" />
                        <stop offset="50%" stopColor="#F59E0B" />
                        <stop offset="100%" stopColor="#10B981" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M17.657 16.657L13.414 20.9A1.998 1.998 0 0110.586 20.9L3.172 13.486A2 2 0 012.586 12.072V5A2 2 0 014.586 3H11.657A2 2 0 0113.071 3.586L20.485 11A2 2 0 0120.485 13.828L17.657 16.657Z"
                      fill="url(#deal259GradProfile)"
                    />
                    <circle cx="7.5" cy="7.5" r="1.5" fill="white" />
                  </svg>
                </div>
                <span style={{ fontStyle: 'italic' }} className="text-xs sm:text-sm font-black tracking-wider text-gray-900 italic text-center truncate max-w-full leading-none">
                  Deal 259
                </span>
              </motion.div>

              {/* Card 3: REWARDS */}
              <motion.div
                whileTap={{ scale: 0.97 }}
                whileHover={{ scale: 1.01 }}
                onClick={() => navigate('/rewards')}
                className="w-full bg-white rounded-2xl p-3 shadow-sm flex flex-col items-center justify-center gap-1 cursor-pointer transition-transform overflow-hidden min-w-0 text-center h-16 sm:h-20 hover:shadow-md"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center shrink-0">
                  <svg
                    className="w-full h-full shrink-0 drop-shadow-xs"
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <defs>
                      <linearGradient id="rewardsGiftGradProfile" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#F59E0B" />
                        <stop offset="30%" stopColor="#EF4444" />
                        <stop offset="70%" stopColor="#EC4899" />
                        <stop offset="100%" stopColor="#8B5CF6" />
                      </linearGradient>
                      <linearGradient id="rewardsRibbonGradProfile" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#FCD34D" />
                        <stop offset="100%" stopColor="#F59E0B" />
                      </linearGradient>
                    </defs>
                    <rect x="3" y="8.5" width="18" height="11.5" rx="2" fill="url(#rewardsGiftGradProfile)" />
                    <rect x="2" y="5" width="20" height="4" rx="1.5" fill="url(#rewardsGiftGradProfile)" filter="brightness(1.15)" />
                    <rect x="10.5" y="5" width="3" height="15" fill="url(#rewardsRibbonGradProfile)" />
                    <rect x="2" y="6.2" width="20" height="1.6" fill="url(#rewardsRibbonGradProfile)" opacity="0.85" />
                    <path d="M12 5.2C10.2 2.2 6.5 1.8 6.5 3.8C6.5 5.5 10.5 5.2 12 5.2Z" fill="url(#rewardsRibbonGradProfile)" />
                    <path d="M12 5.2C13.8 2.2 17.5 1.8 17.5 3.8C17.5 5.5 13.5 5.2 12 5.2Z" fill="url(#rewardsRibbonGradProfile)" />
                  </svg>
                </div>
                <span style={{ fontStyle: 'italic' }} className="text-xs sm:text-sm font-black tracking-wider text-gray-900 italic text-center truncate max-w-full leading-none">
                  Rewards
                </span>
              </motion.div>
            </div>
            <AnimatePresence mode="wait">
              {activeTab === 'overview' && (
                <motion.div
                  key="overview"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -20 }}
                  className="space-y-6"
                >
                  <div className="bg-white rounded-3xl p-8 border border-gray-100 shadow-sm">
                    <div className="flex justify-between items-start mb-8">
                      <div>
                        <h2 className="text-2xl font-black text-gray-900 tracking-tight">Account Overview</h2>
                        <p className="text-sm text-gray-500 mt-1">Manage your public profile and verified information</p>
                      </div>
                      <button
                        onClick={() => setIsEditingProfile(!isEditingProfile)}
                        className="px-4 py-2 touch-target min-h-[44px] bg-gray-50 text-gray-600 rounded-xl text-xs font-black uppercase tracking-widest hover:bg-gray-100 transition-colors border border-gray-100"
                      >
                        {isEditingProfile ? 'Cancel' : 'Edit Profile'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                      <div className="space-y-6">
                        <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-2xl border border-transparent hover:border-primary/20 transition-colors group">
                          <div className="p-3 bg-white rounded-xl shadow-sm group-hover:scale-110 transition-transform">
                            <Mail className="w-5 h-5 text-primary" />
                          </div>
                          <div className="flex flex-col">
                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Email Address</span>
                            <span className="text-sm font-bold text-gray-900">{user.email}</span>
                          </div>
                          <CheckCircle2 className="w-4 h-4 text-blue-500 ml-auto" />
                        </div>

                        <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-2xl border border-transparent hover:border-primary/20 transition-colors group">
                          <div className="p-3 bg-white rounded-xl shadow-sm group-hover:scale-110 transition-transform">
                            <Phone className="w-5 h-5 text-primary" />
                          </div>
                          <div className="flex flex-col flex-1">
                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Phone Number</span>
                            {isEditingProfile ? (
                              <input
                                value={editedPhone}
                                onChange={e => setEditedPhone(e.target.value)}
                                className="text-sm font-bold text-gray-900 bg-white border border-primary/20 rounded-lg px-2 py-1 outline-none mt-1"
                              />
                            ) : (
                              <span className="text-sm font-bold text-gray-900">{user.phone || 'Not provided'}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-6">
                        <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-2xl border border-transparent hover:border-primary/20 transition-colors group">
                          <div className="p-3 bg-white rounded-xl shadow-sm group-hover:scale-110 transition-transform">
                            <User className="w-5 h-5 text-primary" />
                          </div>
                          <div className="flex flex-col flex-1">
                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Full Name</span>
                            {isEditingProfile ? (
                              <input
                                value={editedName}
                                onChange={e => setEditedName(e.target.value)}
                                className="text-sm font-bold text-gray-900 bg-white border border-primary/20 rounded-lg px-2 py-1 outline-none mt-1"
                              />
                            ) : (
                              <span className="text-sm font-bold text-gray-900">{user.displayName}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-2xl border border-transparent hover:border-primary/20 transition-colors group">
                          <div className="p-3 bg-white rounded-xl shadow-sm group-hover:scale-110 transition-transform">
                            <Clock className="w-5 h-5 text-primary" />
                          </div>
                          <div className="flex flex-col">
                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Member Since</span>
                            <span className="text-sm font-bold text-gray-900">{new Date(user.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {isEditingProfile && (
                      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-8 flex justify-end">
                        <button
                          onClick={handleUpdateProfile}
                          className="px-8 py-3 touch-target min-h-[44px] bg-primary text-white rounded-2xl font-bold shadow-xl shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all"
                        >
                          Save Changes
                        </button>
                      </motion.div>
                    )}
                  </div>




                </motion.div>
              )}

              {activeTab === 'orders' && (
                <motion.div
                  key="orders"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="space-y-6"
                >
                  <div className="space-y-6">
                    <h2 className="text-2xl font-black text-gray-900 tracking-tight pb-4 border-b border-gray-100">Purchase History</h2>

                    {orders.length === 0 ? (
                      <div className="py-20 text-center space-y-4">
                        <div className="w-20 h-20 bg-gray-50 rounded-full flex items-center justify-center mx-auto">
                          <Package className="w-10 h-10 text-gray-200" />
                        </div>
                        <p className="text-gray-400 font-medium">You haven't placed any orders yet.</p>
                        <Link to="/products" className="text-primary font-black uppercase tracking-widest text-xs hover:underline">Start Shopping</Link>
                      </div>
                    ) : (
                      <div className="divide-y divide-gray-100">
                        {orders.map(order => (
                          <div
                            key={order.id}
                            onClick={() => navigate(`/track-order/${order.id}`)}
                            className="py-6 space-y-4 hover:bg-gray-50/40 transition-colors cursor-pointer"
                          >
                            <div className="flex flex-wrap justify-between items-start gap-4">
                              <div className="flex flex-col">
                                <span className="text-xs font-black text-gray-400 uppercase tracking-widest mb-1">Order ID</span>
                                <span className="text-sm font-black text-gray-900 italic">#{order.id.startsWith('VBM') ? order.id : order.id.slice(-8).toUpperCase()}</span>
                              </div>
                              <div className="flex gap-4">
                                <div className="flex flex-col items-end">
                                  <span className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">{order.status === 'cancelled' ? 'Canceled Date' : 'Date'}</span>
                                  <span className="text-xs font-bold text-gray-600">{new Date(order.status === 'cancelled' ? (order.cancelledAt || order.statusHistory?.find(s => s.status === 'cancelled')?.timestamp || order.updatedAt || order.createdAt) : order.createdAt).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                                </div>
                                <div className="flex flex-col items-end">
                                  <div className="flex flex-col items-end">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">Status</span>
                                    <span className={`text-[10px] font-black px-3 py-1 rounded-full uppercase tracking-wider ${['cancelled', 'cancel_requested', 'cancel_rejected'].includes(order.status) ? 'bg-red-100 text-red-600' :
                                      order.status === 'returned' ? 'bg-rose-100 text-rose-700' :
                                        order.status === 'refunded' ? 'bg-rose-100 text-rose-700' :
                                          order.status === 'delivered' ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' :
                                            'bg-blue-100 text-blue-600'
                                      }`}>
                                      {['cancelled', 'cancel_requested', 'cancel_rejected'].includes(order.status) ? 'Canceled' :
                                        order.status === 'returned' ? 'Returned' :
                                          order.status === 'refunded' ? 'Refunded' :
                                            order.status === 'delivered' ? formatDeliveredDate(order) : order.status}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </div>

                            {order.status === 'delivered' && (
                              <div className="pt-2 flex items-center justify-between" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center gap-2">
                                  <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                                  <div>
                                    <span className="text-xs font-black text-gray-900 uppercase tracking-wider block">Rate your Experience</span>
                                    <span className="text-[10px] text-gray-500 font-medium">Delivered · Share feedback on your products</span>
                                  </div>
                                </div>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedReviewOrder(order);
                                    setShowReviewModal(true);
                                  }}
                                  className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-gray-950 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all shadow-sm flex items-center gap-1 cursor-pointer"
                                >
                                  <Star className="w-3.5 h-3.5 fill-gray-950" /> Rate
                                </button>
                              </div>
                            )}

                            <div className="flex items-center gap-4 overflow-x-auto py-2 hide-scrollbar">
                              {order.items.map((item, idx) => (
                                <div key={idx} className="flex-shrink-0 w-16 h-16 rounded-xl border border-gray-100 overflow-hidden relative bg-white flex items-center justify-center p-0.5">
                                  <img src={item.image} alt={item.name} className="w-full h-full object-contain" />
                                  {item.quantity > 1 && (
                                    <span className="absolute bottom-1 right-1 bg-primary text-white text-[10px] font-black w-5 h-5 rounded-lg flex items-center justify-center shadow-lg">
                                      {item.quantity}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>

                            {order.trackingId && (
                              <div className="py-2 text-xs flex items-center justify-between text-purple-700 font-bold">
                                <div className="flex items-center gap-2">
                                  <Truck className="w-4 h-4 text-purple-600" />
                                  <span>Tracking: {order.carrier} ({order.trackingId})</span>
                                </div>
                                {order.estimatedDelivery && (
                                  <span>Est. Delivery: {new Date(order.estimatedDelivery).toLocaleDateString()}</span>
                                )}
                              </div>
                            )}

                            <div className="pt-3 border-t border-gray-100 flex justify-between items-center">
                              <div className="flex gap-8">
                                <div className="flex flex-col">
                                  <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Total Price</span>
                                  <span className="text-lg font-black text-gray-900 tracking-tight">₹{order.total.toLocaleString()}</span>
                                </div>
                                <div className="flex flex-col">
                                  <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Payment</span>
                                  <span className="text-sm font-bold text-gray-600 uppercase tracking-wider">{order.paymentMethod}</span>
                                </div>
                              </div>
                              <div className="flex flex-wrap gap-2 justify-end" onClick={(e) => e.stopPropagation()}>
                                {['pending', 'confirmed', 'packed'].includes(order.status) && (
                                  <button
                                    onClick={(e) => { e.stopPropagation(); setSelectedOrderId(order.id); setShowCancelModal(true); }}
                                    className="px-6 py-2.5 bg-red-50 text-red-600 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-red-100 transition-all border border-red-100 flex items-center gap-2"
                                  >
                                    Cancel Order
                                  </button>
                                )}
                                {isOrderEligibleForReturn(order) && !returnRequests[order.id] && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedOrderId(order.id);
                                      setSelectedReturnProducts(order.items.map(i => i.productId));
                                      setShowReturnModal(true);
                                    }}
                                    className="px-6 py-2.5 bg-yellow-50 text-yellow-800 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-yellow-100 transition-all border border-yellow-200 flex items-center gap-2"
                                  >
                                    Request Return
                                  </button>
                                )}
                                {(cancellationRequests[order.id] || cancellationRequests[order.customOrderId]) && (
                                  <span
                                    className="px-4 py-2.5 bg-red-50 text-red-600 rounded-xl text-[10px] font-black uppercase tracking-widest border border-red-100 flex items-center gap-2"
                                  >
                                    Cancellation: {(cancellationRequests[order.id] || cancellationRequests[order.customOrderId]).status.replace('_', ' ')}
                                  </span>
                                )}
                                {(returnRequests[order.id] || returnRequests[order.customOrderId]) && (
                                  <span
                                    className="px-4 py-2.5 bg-purple-50 text-purple-600 rounded-xl text-[10px] font-black uppercase tracking-widest border border-purple-100 flex items-center gap-2"
                                  >
                                    Return: {(returnRequests[order.id] || returnRequests[order.customOrderId]).status.replace('_', ' ')}
                                  </span>
                                )}
                                {['cancelled', 'returned'].includes(order.status) && !(refundRequests[order.id] || refundRequests[order.customOrderId]) && order.paymentStatus !== 'refunded' && (
                                  <button
                                    onClick={(e) => { e.stopPropagation(); setSelectedOrderId(order.id); setShowRefundModal(true); }}
                                    className="px-6 py-2.5 bg-pink-50 text-pink-600 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-pink-100 transition-all border border-pink-100 flex items-center gap-2"
                                  >
                                    Request Refund
                                  </button>
                                )}
                                {(refundRequests[order.id] || refundRequests[order.customOrderId]) && (
                                  <span
                                    className="px-4 py-2.5 bg-pink-50 text-pink-600 rounded-xl text-[10px] font-black uppercase tracking-widest border border-pink-100 flex items-center gap-2"
                                  >
                                    Refund: {(refundRequests[order.id] || refundRequests[order.customOrderId]).status.replace('_', ' ')}
                                  </span>
                                )}
                                <Link
                                  to={`/track-order/${order.id}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="px-6 py-2.5 bg-gray-900 text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-gray-800 transition-all shadow-lg flex items-center gap-2"
                                >
                                  View Details <ChevronRight className="w-3 h-3" />
                                </Link>
                                {['confirmed', 'packed', 'shipped', 'out for delivery', 'delivered', 'processing'].includes(order.status?.toLowerCase() || '') && (
                                  <Link
                                    to={`/track-order/${order.id}`}
                                    onClick={(e) => e.stopPropagation()}
                                    className="px-6 py-2.5 bg-primary text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-primary-hover transition-all shadow-lg flex items-center gap-2"
                                  >
                                    <Truck className="w-4 h-4" /> Track Order
                                  </Link>
                                )}
                                {order.status === 'delivered' && (
                                  <>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedReviewOrder(order);
                                        setShowReviewModal(true);
                                      }}
                                      className="px-6 py-2.5 bg-amber-500 hover:bg-amber-600 text-gray-950 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all shadow-lg flex items-center gap-2 cursor-pointer"
                                    >
                                      <Star className="w-4 h-4 fill-gray-950" /> Rate your Experience
                                    </button>
                                    <button
                                      onClick={(e) => { e.stopPropagation(); setInvoiceModalOrder(order); }}
                                      className="px-6 py-2.5 bg-[#22C55E] text-white hover:bg-emerald-600 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all shadow-lg shadow-emerald-500/20 flex items-center gap-2 cursor-pointer"
                                    >
                                      <FileText className="w-4 h-4" /> Download Invoice
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}

              {activeTab === 'wishlist' && (
                <WishlistSection
                  products={wishlistProducts}
                  onRemove={async (pid) => {
                    if (!user) return;
                    try {
                      const userRef = doc(db, 'users', user.uid);
                      await updateDoc(userRef, {
                        wishlist: arrayRemove(pid)
                      });
                      toast.success('Removed from wishlist');
                    } catch (err) {
                      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`, false);
                      toast.error('Failed to remove');
                    }
                  }}
                />
              )}

              {activeTab === 'addresses' && (
                <motion.div
                  key="addresses"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="space-y-6"
                >
                  <div className="bg-white rounded-3xl p-8 border border-gray-100 shadow-sm">
                    <div className="flex justify-between items-center mb-8">
                      <div>
                        <h2 className="text-2xl font-black text-gray-900 tracking-tight">My Addresses</h2>
                        <p className="text-sm text-gray-500 mt-1">Manage your shipping and billing addresses</p>
                      </div>
                      <button
                        onClick={() => {
                          setEditingAddressIndex(null);
                          setNewAddress({
                            fullName: user?.displayName || '',
                            phone: user?.phone || '',
                            house: '',
                            street: '',
                            landmark: '',
                            city: '',
                            state: '',
                            zip: '',
                            country: 'India',
                            label: 'Home'
                          });
                          setShowAddressModal(true);
                        }}
                        className="p-3 bg-primary text-white rounded-2xl shadow-xl shadow-primary/20 hover:scale-105 active:scale-95 transition-all"
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {user.addresses && user.addresses.length > 0 ? (
                        user.addresses.map((addr, idx) => {
                          const isDefault = JSON.stringify(addr) === JSON.stringify(user.address);
                          return (
                            <div key={idx} className={`p-6 rounded-3xl border-2 transition-all relative group overflow-hidden ${isDefault ? 'bg-gray-50 border-primary/20' : 'bg-white border-gray-100 hover:border-gray-200'
                              }`}>
                              <div className="absolute top-0 right-0 p-3 flex gap-2">
                                <button
                                  onClick={() => {
                                    setEditingAddressIndex(idx);
                                    setNewAddress(addr);
                                    setShowAddressModal(true);
                                  }}
                                  className="w-8 h-8 rounded-lg bg-white shadow-sm flex items-center justify-center text-gray-400 hover:text-primary transition-colors border border-gray-50"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => handleRemoveAddress(idx)}
                                  className="w-8 h-8 rounded-lg bg-white shadow-sm flex items-center justify-center text-gray-400 hover:text-red-500 transition-colors border border-gray-50"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                              <div className="flex items-center gap-3 mb-4">
                                <div className={`p-2 rounded-xl ${isDefault ? 'bg-primary text-white' : 'bg-gray-100 text-gray-400'}`}>
                                  <MapPin className="w-5 h-5" />
                                </div>
                                <span className="text-xs font-black uppercase tracking-widest text-gray-900">
                                  {addr.label || (isDefault ? 'Default Address' : 'Saved Address')}
                                </span>
                              </div>
                              <div className="space-y-1">
                                <p className="text-sm font-black text-gray-900">{addr.fullName}</p>
                                <p className="text-xs font-bold text-gray-500">{addr.phone}</p>
                                <p className="text-sm text-gray-600 mt-2">{addr.house}, {addr.street}</p>
                                {addr.landmark && <p className="text-xs text-gray-400">Landmark: {addr.landmark}</p>}
                                <p className="text-sm text-gray-600">{addr.city}, {addr.state}, {addr.country} - {addr.zip}</p>
                              </div>
                              {!isDefault && (
                                <button
                                  onClick={() => handleSetDefaultAddress(addr)}
                                  className="mt-4 text-[10px] font-black uppercase tracking-widest text-primary hover:underline"
                                >
                                  Set as Default
                                </button>
                              )}
                            </div>
                          );
                        })
                      ) : (
                        <div className="col-span-full py-20 text-center border-2 border-dashed border-gray-100 rounded-3xl">
                          <MapPin className="w-10 h-10 text-gray-200 mx-auto mb-4" />
                          <p className="text-gray-400 font-bold">Add your first shipping address</p>
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}

              {activeTab === 'settings' && (
                <motion.div
                  key="settings"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="space-y-6"
                >
                  <div className="bg-white rounded-3xl p-8 border border-gray-100 shadow-sm">
                    <h2 className="text-2xl font-black text-gray-900 tracking-tight mb-8">Account Settings</h2>

                    <div className="space-y-6">
                      {/* Language Preference Setting */}
                      <div className="p-6 bg-gray-50 rounded-3xl flex items-center justify-between group hover:bg-white hover:border-emerald-500/20 border border-transparent transition-all">
                        <div className="flex items-center gap-4">
                          <div className="p-3 bg-white rounded-2xl shadow-sm text-emerald-600">
                            <Globe className="w-6 h-6" />
                          </div>
                          <div>
                            <h4 className="text-sm font-black text-gray-900">{siteStrings.language || 'Language'}</h4>
                            <p className="text-xs text-gray-500 mt-1">
                              Current: <span className="font-bold text-emerald-700">{currentLangOption.nativeName} ({currentLangOption.name})</span>
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={openLanguageModal}
                          className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-sm transition-all cursor-pointer"
                        >
                          {siteStrings.changeLanguage || 'Language'}
                        </button>
                      </div>

                      <div className="p-6 bg-gray-50 rounded-3xl flex items-center justify-between group hover:bg-white hover:border-primary/20 border border-transparent transition-all">
                        <div className="flex items-center gap-4">
                          <div className="p-3 bg-white rounded-2xl shadow-sm text-primary">
                            <ShieldCheck className="w-6 h-6" />
                          </div>
                          <div>
                            <h4 className="text-sm font-black text-gray-900">Account Security</h4>
                            <p className="text-xs text-gray-500 mt-1">Manage your password and authentication</p>
                          </div>
                        </div>
                        <button
                          onClick={handlePasswordReset}
                          className="px-6 py-2.5 bg-gray-900 text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:scale-105 active:scale-95 transition-all"
                        >
                          Reset Password
                        </button>
                      </div>

                      <div className="p-6 bg-gray-50 rounded-3xl flex items-center justify-between group hover:bg-white hover:border-primary/20 border border-transparent transition-all">
                        <div className="flex items-center gap-4">
                          <div className="p-3 bg-white rounded-2xl shadow-sm text-primary">
                            <Bell className="w-6 h-6" />
                          </div>
                          <div>
                            <h4 className="text-sm font-black text-gray-900">Notification Settings</h4>
                            <p className="text-xs text-gray-500 mt-1">Manage order updates, promotional notifications & channels</p>
                          </div>
                        </div>
                        <button
                          onClick={() => setShowPreferencesModal(true)}
                          className="px-6 py-2.5 bg-primary text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:scale-105 active:scale-95 transition-all"
                        >
                          Manage Preferences
                        </button>
                      </div>



                      {(user?.role === 'admin' || user?.role === 'super_admin') && (
                        <div className="p-6 bg-primary/5 rounded-3xl flex items-center justify-between group hover:bg-white hover:border-primary/20 border border-transparent transition-all">
                          <div className="flex items-center gap-4">
                            <div className="p-3 bg-white rounded-2xl shadow-sm text-primary">
                              <LayoutDashboard className="w-6 h-6" />
                            </div>
                            <div>
                              <h4 className="text-sm font-black text-primary">Admin Access</h4>
                              <p className="text-xs text-gray-500 mt-1">Visit the administration dashboard</p>
                            </div>
                          </div>
                          <Link
                            to="/admin"
                            className="px-6 py-2.5 bg-primary text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:scale-105 active:scale-95 transition-all"
                          >
                            Go to Admin
                          </Link>
                        </div>
                      )}

                      <div className="p-8 bg-red-50 rounded-3xl mt-12">
                        <h4 className="text-sm font-black text-red-600 mb-2">Danger Zone</h4>
                        <p className="text-xs text-red-500/70 mb-6">Permanently delete your account and all associated data. This action cannot be undone.</p>
                        <button className="px-8 py-3 bg-red-500 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-red-600 shadow-xl shadow-red-500/20 transition-all">
                          Delete Account
                        </button>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      <AddressModal
        show={showAddressModal}
        onClose={() => setShowAddressModal(false)}
        address={newAddress}
        setAddress={setNewAddress}
        onSave={handleSaveAddress}
        isEditing={editingAddressIndex !== null}
      />

      {/* Cancel Order Modal */}
      <AnimatePresence>
        {showCancelModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowCancelModal(false)} className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
            <motion.div initial={{ scale: 0.9, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} className="bg-white rounded-[40px] w-full max-w-md p-8 shadow-2xl relative z-10">
              <h3 className="text-2xl font-black text-gray-900 mb-4">Cancel Order</h3>
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Reason for Cancellation</label>
                  <select value={cancelReason} onChange={e => setCancelReason(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all">
                    <option value="" disabled>Select Reason</option>
                    <option value="Changed my mind">Changed my mind</option>
                    <option value="Ordered by mistake">Ordered by mistake</option>
                    <option value="Found better price elsewhere">Found better price elsewhere</option>
                    <option value="Delivery is taking too long">Delivery is taking too long</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="mt-8 flex gap-3">
                  <button onClick={() => setShowCancelModal(false)} className="flex-1 py-4 touch-target min-h-[44px] rounded-2xl font-black uppercase tracking-widest text-[10px] border border-gray-100 text-gray-400 hover:bg-gray-50 transition-all">
                    Close
                  </button>
                  <button onClick={handleCancelOrder} disabled={isSubmitting || !cancelReason} className="flex-2 py-4 touch-target min-h-[44px] bg-red-500 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-red-500/20 hover:bg-red-600 active:scale-95 transition-all disabled:opacity-50">
                    {isSubmitting ? 'Cancelling...' : 'Confirm Cancel'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Request Refund Modal */}
      <AnimatePresence>
        {showRefundModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowRefundModal(false)} className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
            <motion.div initial={{ scale: 0.9, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} className="bg-white rounded-[40px] w-full max-w-md p-8 shadow-2xl relative z-10">
              <h3 className="text-2xl font-black text-gray-900 mb-4">Request Refund</h3>
              <p className="text-sm text-gray-500 mb-6 font-medium">Please note that you can only request a refund for cancelled or returned orders.</p>
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Reason for Refund *</label>
                  <select value={refundReason} onChange={e => setRefundReason(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all">
                    <option value="Order Cancelled">Order Cancelled</option>
                    <option value="Order Returned">Order Returned</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="mt-8 flex gap-3">
                  <button onClick={() => setShowRefundModal(false)} className="flex-1 py-4 touch-target min-h-[44px] rounded-2xl font-black uppercase tracking-widest text-[10px] border border-gray-100 text-gray-400 hover:bg-gray-50 transition-all">
                    Close
                  </button>
                  <button onClick={handleRequestRefund} disabled={isSubmitting || !refundReason} className="flex-2 py-4 touch-target min-h-[44px] bg-pink-500 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-pink-500/20 hover:bg-pink-600 active:scale-95 transition-all disabled:opacity-50">
                    {isSubmitting ? 'Requesting...' : 'Confirm Refund'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Request Return Modal */}
      <AnimatePresence>
        {showReturnModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowReturnModal(false)} className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
            <motion.div initial={{ scale: 0.9, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} className="bg-white rounded-[40px] w-full max-w-lg p-8 shadow-2xl relative z-10 max-h-[90vh] overflow-y-auto">
              <h3 className="text-2xl font-black text-gray-900 mb-4">Request Return</h3>
              <p className="text-sm text-gray-500 mb-6 font-medium">Please note that returns are only accepted for wrong or defective products.</p>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Select Items to Return *</label>
                  <div className="bg-gray-50 border border-gray-100 rounded-2xl p-4 space-y-3 max-h-[200px] overflow-y-auto">
                    {orders.find(o => o.id === selectedOrderId)?.items.map((item, idx) => (
                      <label key={idx} className="flex items-center gap-3 cursor-pointer group">
                        <input
                          type="checkbox"
                          checked={selectedReturnProducts.includes(item.productId)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedReturnProducts(prev => [...prev, item.productId]);
                            } else {
                              setSelectedReturnProducts(prev => prev.filter(id => id !== item.productId));
                            }
                          }}
                          className="w-5 h-5 rounded-md text-primary focus:ring-primary border-gray-300"
                        />
                        <img src={item.image} alt={item.name} className="w-12 h-12 rounded-xl object-cover" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-gray-900 truncate">{item.name}</p>
                          <p className="text-xs text-gray-500">Qty: {item.quantity}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Reason for Return *</label>
                  <select value={returnReason} onChange={e => setReturnReason(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all">
                    <option value="Wrong Product Received">Wrong Product Received</option>
                    <option value="Defective/Damaged Product Received">Defective/Damaged Product Received</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Comments (Optional)</label>
                  <textarea value={returnComments} onChange={e => setReturnComments(e.target.value)} rows={3} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all" placeholder="Explain the issue..." />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Proof Images (Required) *</label>
                  <div className="flex gap-4 overflow-x-auto pb-2">
                    {returnImages.map((img, idx) => (
                      <div key={idx} className="relative w-20 h-20 flex-shrink-0 rounded-2xl border border-gray-200 overflow-hidden">
                        <img src={img} alt="proof" className="w-full h-full object-cover" />
                        <button onClick={() => removeImage(idx)} className="absolute top-1 right-1 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center shadow-lg"><Trash2 className="w-3 h-3" /></button>
                      </div>
                    ))}
                    {returnImages.length < 3 && (
                      <label className="w-20 h-20 flex-shrink-0 flex items-center justify-center border-2 border-dashed border-gray-200 rounded-2xl text-gray-400 hover:text-primary hover:border-primary transition-colors cursor-pointer">
                        <Plus className="w-6 h-6" />
                        <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                      </label>
                    )}
                  </div>
                </div>

                <div className="mt-8 flex gap-3">
                  <button onClick={() => setShowReturnModal(false)} className="flex-1 py-4 touch-target min-h-[44px] rounded-2xl font-black uppercase tracking-widest text-[10px] border border-gray-100 text-gray-400 hover:bg-gray-50 transition-all">
                    Cancel
                  </button>                  <button onClick={handleRequestReturn} disabled={isSubmitting || returnImages.length === 0 || selectedReturnProducts.length === 0} className="flex-2 py-4 touch-target min-h-[44px] bg-primary text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all disabled:opacity-50">
                    {isSubmitting ? 'Submitting...' : 'Submit Request'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Tax Invoice Modal */}
      {invoiceModalOrder && (
        <InvoiceModal
          order={invoiceModalOrder}
          isOpen={!!invoiceModalOrder}
          onClose={() => setInvoiceModalOrder(null)}
        />
      )}

      <AddressModal
        show={showAddressModal}
        onClose={() => setShowAddressModal(false)}
        address={newAddress}
        setAddress={setNewAddress}
        onSave={handleSaveAddress}
        isEditing={editingAddressIndex !== null}
      />

      {/* Cancel Order Modal */}
      <AnimatePresence>
        {showCancelModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowCancelModal(false)} className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
            <motion.div initial={{ scale: 0.9, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} className="bg-white rounded-[40px] w-full max-w-md p-8 shadow-2xl relative z-10">
              <h3 className="text-2xl font-black text-gray-900 mb-4">Cancel Order</h3>
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Reason for Cancellation</label>
                  <select value={cancelReason} onChange={e => setCancelReason(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all">
                    <option value="" disabled>Select Reason</option>
                    <option value="Changed my mind">Changed my mind</option>
                    <option value="Ordered by mistake">Ordered by mistake</option>
                    <option value="Found better price elsewhere">Found better price elsewhere</option>
                    <option value="Delivery is taking too long">Delivery is taking too long</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="mt-8 flex gap-3">
                  <button onClick={() => setShowCancelModal(false)} className="flex-1 py-4 touch-target min-h-[44px] rounded-2xl font-black uppercase tracking-widest text-[10px] border border-gray-100 text-gray-400 hover:bg-gray-50 transition-all">
                    Close
                  </button>
                  <button onClick={handleCancelOrder} disabled={isSubmitting || !cancelReason} className="flex-2 py-4 touch-target min-h-[44px] bg-red-500 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-red-500/20 hover:bg-red-600 active:scale-95 transition-all disabled:opacity-50">
                    {isSubmitting ? 'Cancelling...' : 'Confirm Cancel'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Request Refund Modal */}
      <AnimatePresence>
        {showRefundModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowRefundModal(false)} className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
            <motion.div initial={{ scale: 0.9, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} className="bg-white rounded-[40px] w-full max-w-md p-8 shadow-2xl relative z-10">
              <h3 className="text-2xl font-black text-gray-900 mb-4">Request Refund</h3>
              <p className="text-sm text-gray-500 mb-6 font-medium">Please note that you can only request a refund for cancelled or returned orders.</p>
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Reason for Refund *</label>
                  <select value={refundReason} onChange={e => setRefundReason(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all">
                    <option value="Order Cancelled">Order Cancelled</option>
                    <option value="Order Returned">Order Returned</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="mt-8 flex gap-3">
                  <button onClick={() => setShowRefundModal(false)} className="flex-1 py-4 touch-target min-h-[44px] rounded-2xl font-black uppercase tracking-widest text-[10px] border border-gray-100 text-gray-400 hover:bg-gray-50 transition-all">
                    Close
                  </button>
                  <button onClick={handleRequestRefund} disabled={isSubmitting || !refundReason} className="flex-2 py-4 touch-target min-h-[44px] bg-pink-500 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-pink-500/20 hover:bg-pink-600 active:scale-95 transition-all disabled:opacity-50">
                    {isSubmitting ? 'Requesting...' : 'Confirm Refund'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Request Return Modal */}
      <AnimatePresence>
        {showReturnModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowReturnModal(false)} className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
            <motion.div initial={{ scale: 0.9, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} className="bg-white rounded-[40px] w-full max-w-lg p-8 shadow-2xl relative z-10 max-h-[90vh] overflow-y-auto">
              <h3 className="text-2xl font-black text-gray-900 mb-4">Request Return</h3>
              <p className="text-sm text-gray-500 mb-6 font-medium">Please note that returns are only accepted for wrong or defective products.</p>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Select Items to Return *</label>
                  <div className="bg-gray-50 border border-gray-100 rounded-2xl p-4 space-y-3 max-h-[200px] overflow-y-auto">
                    {orders.find(o => o.id === selectedOrderId)?.items.map((item, idx) => (
                      <label key={idx} className="flex items-center gap-3 cursor-pointer group">
                        <input
                          type="checkbox"
                          checked={selectedReturnProducts.includes(item.productId)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedReturnProducts(prev => [...prev, item.productId]);
                            } else {
                              setSelectedReturnProducts(prev => prev.filter(id => id !== item.productId));
                            }
                          }}
                          className="w-5 h-5 rounded-md text-primary focus:ring-primary border-gray-300"
                        />
                        <img src={item.image} alt={item.name} className="w-12 h-12 rounded-xl object-cover" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-gray-900 truncate">{item.name}</p>
                          <p className="text-xs text-gray-500">Qty: {item.quantity}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Reason for Return *</label>
                  <select value={returnReason} onChange={e => setReturnReason(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all">
                    <option value="Wrong Product Received">Wrong Product Received</option>
                    <option value="Defective/Damaged Product Received">Defective/Damaged Product Received</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Comments (Optional)</label>
                  <textarea value={returnComments} onChange={e => setReturnComments(e.target.value)} rows={3} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all" placeholder="Explain the issue..." />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Proof Images (Required) *</label>
                  <div className="flex gap-4 overflow-x-auto pb-2">
                    {returnImages.map((img, idx) => (
                      <div key={idx} className="relative w-20 h-20 flex-shrink-0 rounded-2xl border border-gray-200 overflow-hidden">
                        <img src={img} alt="proof" className="w-full h-full object-cover" />
                        <button onClick={() => removeImage(idx)} className="absolute top-1 right-1 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center shadow-lg"><Trash2 className="w-3 h-3" /></button>
                      </div>
                    ))}
                    {returnImages.length < 3 && (
                      <label className="w-20 h-20 flex-shrink-0 flex items-center justify-center border-2 border-dashed border-gray-200 rounded-2xl text-gray-400 hover:text-primary hover:border-primary transition-colors cursor-pointer">
                        <Plus className="w-6 h-6" />
                        <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                      </label>
                    )}
                  </div>
                </div>

                <div className="mt-8 flex gap-3">
                  <button onClick={() => setShowReturnModal(false)} className="flex-1 py-4 touch-target min-h-[44px] rounded-2xl font-black uppercase tracking-widest text-[10px] border border-gray-100 text-gray-400 hover:bg-gray-50 transition-all">
                    Cancel
                  </button>
                  <button onClick={handleRequestReturn} disabled={isSubmitting || returnImages.length === 0 || selectedReturnProducts.length === 0} className="flex-2 py-4 touch-target min-h-[44px] bg-primary text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all disabled:opacity-50">
                    {isSubmitting ? 'Submitting...' : 'Submit Request'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Tax Invoice Modal */}
      {invoiceModalOrder && (
        <InvoiceModal
          order={invoiceModalOrder}
          isOpen={!!invoiceModalOrder}
          onClose={() => setInvoiceModalOrder(null)}
        />
      )}

      {selectedReviewOrder && (
        <ReviewModal
          isOpen={showReviewModal}
          onClose={() => {
            setShowReviewModal(false);
            setSelectedReviewOrder(null);
          }}
          order={selectedReviewOrder}
          user={user}
        />
      )}

      <CustomerNotificationPreferencesModal
        isOpen={showPreferencesModal}
        onClose={() => setShowPreferencesModal(false)}
      />
    </div>
  );
}

function AddressModal({
  show,
  onClose,
  address,
  setAddress,
  onSave,
  isEditing
}: {
  show: boolean;
  onClose: () => void;
  address: Address;
  setAddress: React.Dispatch<React.SetStateAction<Address>>;
  onSave: () => void;
  isEditing: boolean;
}) {
  const [zipLoading, setZipLoading] = useState(false);

  if (!show) return null;

  const handleZipcodeLookup = async (zipCode: string, countryVal: string) => {
    const cleanZip = (zipCode || '').trim().replace(/\D/g, '').slice(0, 6);
    if (!cleanZip || cleanZip.length !== 6) return;
    setZipLoading(true);
    try {
      const info = await lookupZipcode(cleanZip, countryVal);
      setAddress(prev => ({
        ...prev,
        zip: cleanZip,
        street: info.area || info.city,
        city: info.city,
        state: info.state,
        country: info.country
      }));
      toast.success(`Pincode detected: ${info.city}, ${info.state}, ${info.country}`);
    } catch (err: any) {
      toast.warning('Please enter a valid PIN code.');
    } finally {
      setZipLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
      />
      <motion.div
        initial={{ scale: 0.9, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        className="bg-white rounded-[40px] w-full max-w-lg p-8 shadow-2xl relative z-10 max-h-[90vh] overflow-y-auto"
      >
        <h3 className="text-2xl font-black text-gray-900 tracking-tight mb-2">
          {isEditing ? 'Edit Address' : 'Add New Address'}
        </h3>
        <p className="text-sm text-gray-500 mb-6 font-medium">Please provide your complete shipping details</p>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Address Label</label>
            <div className="flex gap-2 mb-2">
              {['Home', 'Work', 'Other'].map(lbl => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setAddress({ ...address, label: lbl })}
                  className={`px-4 py-2 touch-target min-h-[44px] rounded-xl text-xs font-bold uppercase tracking-wider transition-all border ${(address.label || 'Home') === lbl
                    ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20'
                    : 'bg-gray-50 text-gray-500 border-gray-100 hover:bg-gray-100'
                    }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Full Name *</label>
              <input
                value={address.fullName || ''}
                onChange={e => setAddress({ ...address, fullName: e.target.value })}
                placeholder="Full Name"
                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Phone Number *</label>
              <input
                value={address.phone || ''}
                onChange={e => setAddress({ ...address, phone: e.target.value })}
                placeholder="Phone Number"
                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">House / Apartment *</label>
              <input
                value={address.house || ''}
                onChange={e => setAddress({ ...address, house: e.target.value })}
                placeholder="Flat / House No. / Villa"
                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Street Address *</label>
              <input
                value={address.street || ''}
                onChange={e => setAddress({ ...address, street: e.target.value })}
                placeholder="Street / Area / Locality"
                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Pincode / Zipcode *</label>
              <div className="relative">
                <input
                  value={address.zip || ''}
                  maxLength={6}
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setAddress(prev => ({ ...prev, zip: val }));
                    if (val.length === 6) {
                      handleZipcodeLookup(val, address.country || 'India');
                    }
                  }}
                  onBlur={() => {
                    if (address.zip && address.zip.length === 6) {
                      handleZipcodeLookup(address.zip, address.country || 'India');
                    }
                  }}
                  placeholder="6-digit Pincode"
                  className="w-full bg-gray-50 border border-gray-100 rounded-2xl pl-4 pr-10 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
                  required
                />
                {zipLoading && (
                  <div className="absolute right-3 top-3.5 flex items-center justify-center">
                    <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
                  </div>
                )}
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Country *</label>
              <input
                value={address.country || ''}
                onChange={e => setAddress({ ...address, country: e.target.value })}
                placeholder="Country"
                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">Landmark</label>
              <input
                value={address.landmark || ''}
                onChange={e => setAddress({ ...address, landmark: e.target.value })}
                placeholder="e.g. Near Temple"
                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">City *</label>
              <input
                value={address.city || ''}
                onChange={e => setAddress({ ...address, city: e.target.value })}
                placeholder="City"
                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-400 ml-1">State *</label>
              <input
                value={address.state || ''}
                onChange={e => setAddress({ ...address, state: e.target.value })}
                placeholder="State"
                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold focus:bg-white focus:border-primary outline-none transition-all"
                required
              />
            </div>
          </div>
        </div>

        <div className="mt-8 flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 py-4 touch-target min-h-[44px] rounded-2xl font-black uppercase tracking-widest text-[10px] border border-gray-100 text-gray-400 hover:bg-gray-50 transition-all"
          >
            Cancel
          </button>
          <button
            onClick={onSave}
            className="flex-2 py-4 touch-target min-h-[44px] bg-primary text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all"
          >
            {isEditing ? 'Update Address' : 'Save Address'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function WishlistSection({ products, onRemove }: { products: Product[], onRemove: (id: string) => void }) {
  const navigate = useNavigate();

  return (
    <motion.div key="wishlist" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="space-y-6">
      <div className="bg-white p-8 rounded-[32px] border border-gray-100 shadow-sm flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-black text-gray-900 tracking-tight">My Wishlist</h2>
          <p className="text-sm text-gray-500 mt-1">Items you've saved for later</p>
        </div>
      </div>

      {products.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-6">
          {products.map((product) => (
            <div
              key={product.id}
              onClick={() => navigate(`/products/${getProductSlug(product)}`)}
              className="bg-white p-4 rounded-[32px] border border-gray-100 shadow-sm flex gap-4 group hover:border-primary/20 hover:shadow-lg hover:scale-[1.01] transition-all cursor-pointer"
            >
              <div className="w-28 h-28 rounded-2xl overflow-hidden bg-gray-50 flex-shrink-0 p-1.5 flex items-center justify-center border border-gray-100">
                <img src={product.images[0]} alt={product.name} className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-500" />
              </div>
              <div className="flex-1 min-w-0 flex flex-col justify-between py-1">
                <div>
                  <h3 className="font-bold text-gray-900 truncate text-sm">{product.name}</h3>
                  <p className="text-lg font-black text-primary mt-1 tracking-tight">₹{product.discountPrice?.toLocaleString() || product.price?.toLocaleString() || '0'}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    to={`/products/${getProductSlug(product)}`}
                    onClick={(e) => e.stopPropagation()}
                    className="flex-1 bg-gray-50 touch-target min-h-[44px] text-gray-900 py-2 rounded-xl text-center text-[10px] font-black uppercase tracking-wider hover:bg-gray-100 transition-colors flex items-center justify-center"
                  >
                    View Specs
                  </Link>
                  <button
                    onClick={(e) => { e.stopPropagation(); onRemove(product.id); }}
                    className="p-3 touch-target min-h-[44px] min-w-[44px] text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all flex items-center justify-center"
                    aria-label="Remove from wishlist"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white rounded-[32px] p-20 text-center border-2 border-dashed border-gray-100">
          <div className="w-20 h-20 bg-gray-50 rounded-3xl flex items-center justify-center mx-auto mb-6">
            <Heart className="w-10 h-10 text-gray-200" />
          </div>
          <h3 className="text-xl font-bold text-gray-900 mb-2">Your wishlist is empty</h3>
          <p className="text-gray-500 mb-8 max-w-sm mx-auto">Found something amazing? Tap the heart icon to save it here!</p>
          <Link to="/products" className="bg-primary text-white px-8 py-4 rounded-2xl font-black uppercase tracking-widest text-xs shadow-xl shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all inline-block">
            Start Exploring
          </Link>
        </div>
      )}
    </motion.div>
  );
}

