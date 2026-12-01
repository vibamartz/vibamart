import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MapPin, Phone, CreditCard, Banknote, ShieldCheck, CheckCircle2,
  ArrowRight, Plus, Check, Edit2, AlertCircle, ShoppingBag
} from 'lucide-react';
import { collection, addDoc, doc, setDoc, getDoc, updateDoc, arrayUnion } from 'firebase/firestore';
import { db } from '../../backend/firebase/firebase';
import { Address, Order } from '../../shared/types';
import { useCartStore, useAuthStore } from '../../backend/store';
import { useLocationStore } from '../../shared/utilities/useLocationStore';
import { lookupZipcode } from '../../backend/services/zipcode';
import toast from 'react-hot-toast';
import { motion, AnimatePresence } from 'motion/react';
import { processPayment, PaymentResult } from '../../shared/utils/razorpay';
import { NotificationEngine, sanitizeFirestoreData } from '../../backend/services/notificationEngine';
import LocationPickerModal from '../../desktop/components/LocationPickerModal';
import { calculateShippingFee } from '../../shared/utilities/shippingUtils';
import { generateUniqueOrderId } from '../../shared/utilities/orderUtils';



export default function MobileCheckoutScreen() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const { items, total, clearCart } = useCartStore();
  const { savedAddresses, selectedAddress: activeStoreAddress, addSavedAddress } = useLocationStore();

  const [addresses, setAddresses] = useState<Address[]>(savedAddresses.length > 0 ? savedAddresses : (user?.addresses || []));
  const [selectedAddressIndex, setSelectedAddressIndex] = useState<number>(0);
  const [contactPhone, setContactPhone] = useState<string>(user?.phone || user?.address?.phone || '');
  const [contactName, setContactName] = useState<string>(user?.displayName || '');
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'razorpay' | 'upi' | 'wallet'>('cod');
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);

  const [showAddressModal, setShowAddressModal] = useState(false);
  const [showLocationPickerModal, setShowLocationPickerModal] = useState(false);
  const [newFullName, setNewFullName] = useState(user?.displayName || '');

  const [newPhone, setNewPhone] = useState(user?.phone || '');
  const [newHouse, setNewHouse] = useState('');
  const [newStreet, setNewStreet] = useState('');
  const [newCity, setNewCity] = useState('');
  const [newState, setNewState] = useState('');
  const [newCountry, setNewCountry] = useState('India');
  const [newZip, setNewZip] = useState('');

  const cartTotal = total();
  const totalMRP = items.reduce((acc, item) => {
    const origPrice = item.product.price || item.product.discountPrice || 0;
    const variant = item.variantId ? item.product.variants?.find(v => v.id === item.variantId) : null;
    const extra = variant?.extraPrice || 0;
    return acc + (origPrice + extra) * item.quantity;
  }, 0);
  const discount = Math.max(0, totalMRP - cartTotal);
  const deliveryCharge = calculateShippingFee(items, cartTotal);

  // Per-product COD check: COD is available only if ALL products in cart have COD enabled
  const isCodAvailableForCart = items.length > 0 && items.every(i => i.product && i.product.isCodAllowed !== false);
  const codFee = (paymentMethod === 'cod' && isCodAvailableForCart) ? 9 : 0;
  const grandTotal = cartTotal + deliveryCharge + codFee;

  useEffect(() => {
    if (!isCodAvailableForCart && paymentMethod === 'cod') {
      setPaymentMethod('razorpay');
    }
  }, [isCodAvailableForCart, paymentMethod]);

  useEffect(() => {
    if (savedAddresses.length > 0) {
      setAddresses(savedAddresses);
    } else if (user?.addresses && user.addresses.length > 0) {
      setAddresses(user.addresses);
    } else if (user?.address) {
      setAddresses([user.address]);
    }
  }, [savedAddresses, user]);

  const selectedAddress = addresses[selectedAddressIndex] || activeStoreAddress || user?.address || {
    fullName: contactName || user?.displayName || 'Customer',
    phone: contactPhone || user?.phone || '',
    house: '',
    street: '',
    city: '',
    state: '',
    country: 'India',
    zip: ''
  };

  useEffect(() => {
    const resolvedPhone = user?.phone || selectedAddress?.phone || user?.address?.phone || '';
    const resolvedName = user?.displayName || selectedAddress?.fullName || '';
    if (!contactPhone && resolvedPhone) setContactPhone(resolvedPhone);
    if (!contactName && resolvedName) setContactName(resolvedName);
  }, [user?.phone, user?.displayName, user?.address?.phone, selectedAddress?.phone, selectedAddress?.fullName]);

  const handleSaveNewAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFullName || !newPhone || !newHouse || !newStreet || !newZip) {
      toast.warning("Please enter your complete address.");
      return;
    }

    const addr: Address = {
      id: Date.now().toString(),
      fullName: newFullName,
      phone: newPhone,
      house: newHouse,
      street: newStreet,
      city: newCity,
      state: newState,
      country: newCountry,
      zip: newZip,
      label: 'Home'
    };

    const updatedAddresses = [...addresses, addr];
    setAddresses(updatedAddresses);
    setSelectedAddressIndex(updatedAddresses.length - 1);
    setShowAddressModal(false);

    // Save to user profile if logged in
    if (user) {
      try {
        await setDoc(doc(db, 'users', user.uid), { addresses: updatedAddresses }, { merge: true });
        toast.success("Address saved successfully.");
      } catch (err) {
        console.error("Failed to save address:", err);
      }
    }
  };

  const handlePlaceOrder = async () => {
    if (items.length === 0) {
      toast.warning("Your cart is empty.");
      return;
    }
    if (!selectedAddress || !selectedAddress.street) {
      toast.warning("Please select a delivery address.");
      return;
    }
    const effectivePhone = (contactPhone || selectedAddress.phone || user?.phone || '').replace(/\D/g, '');
    if (!effectivePhone || effectivePhone.length < 10) {
      toast.warning("Please enter a valid mobile number.");
      return;
    }

    // Validate stock for all cart items before proceeding
    const invalidItems = items.filter(item => {
      const p = item.product;
      const variant = item.variantId ? p?.variants?.find(v => v.id === item.variantId) : null;
      const stock = variant ? variant.stock : p?.stock;
      return !p || p.inStock === false || p.status === 'out_of_stock' || p.status === 'inactive' || stock === undefined || stock <= 0 || item.quantity > stock;
    });

    if (invalidItems.length > 0) {
      const validItems = items.filter(item => !invalidItems.includes(item));
      useCartStore.getState().setItems(validItems);
      toast.error("Some out-of-stock items were automatically removed from your cart.");
      return;
    }

    setIsPlacingOrder(true);

    let payResult: PaymentResult = { success: true, verified: false, method: paymentMethod, paymentId: '' };

    if (paymentMethod !== 'cod') {
      payResult = await processPayment({
        amount: grandTotal,
        currency: 'INR',
        name: 'ViBa Mart',
        description: 'Order Checkout Payment',
        preferredMethod: paymentMethod === 'upi' ? 'upi' : 'razorpay',
        prefill: {
          name: selectedAddress.fullName || contactName || user?.displayName || '',
          email: user?.email || '',
          contact: contactPhone || selectedAddress.phone || user?.phone || ''
        }
      });

      if (!payResult.success || !payResult.verified) {
        setIsPlacingOrder(false);
        if (payResult.error && payResult.error !== 'Payment cancelled by user') {
          toast.error(payResult.error || "Payment failed. Please try again.");
        } else if (payResult.error === 'Payment cancelled by user') {
          toast.warning("Payment cancelled.");
        } else {
          toast.error("Payment verification failed. Order not placed.");
        }
        return;
      }
    }

    const rawOrder: any = {
      customerId: user ? user.uid : 'guest',
      contactEmail: user?.email || 'guest@vibamart.com',
      contactName: selectedAddress.fullName || contactName || 'Guest User',
      contactPhone: contactPhone || selectedAddress.phone || user?.phone || '',
      items: items.map(i => {
        const variant = i.variantId ? i.product.variants?.find(v => v.id === i.variantId) : null;
        const basePrice = (variant?.price && variant.price > 0) ? variant.price : (i.product.discountPrice || i.product.price);
        const finalPrice = (variant?.price && variant.price > 0) ? variant.price : (basePrice + (variant?.extraPrice || 0));

        let selectedAttrs: Record<string, string> = {};
        if (variant?.attributes && Object.keys(variant.attributes).length > 0) {
          selectedAttrs = { ...variant.attributes };
        } else if (variant?.attributeValues && Object.keys(variant.attributeValues).length > 0) {
          selectedAttrs = { ...variant.attributeValues };
        } else if (variant) {
          if (variant.color || variant.colorName) selectedAttrs['Color'] = variant.color || variant.colorName || '';
          if (variant.size || variant.shoeSize) selectedAttrs['Size'] = variant.size || variant.shoeSize || '';
          if (variant.storage) selectedAttrs['Storage'] = variant.storage;
          if (variant.ram) selectedAttrs['RAM'] = variant.ram;
          if (variant.shade) selectedAttrs['Shade'] = variant.shade;
          if (variant.volume) selectedAttrs['Volume'] = variant.volume;
          if (variant.material) selectedAttrs['Material'] = variant.material;
          if (variant.model) selectedAttrs['Model'] = variant.model;
        }

        const variantTitle = variant?.name || (
          Object.keys(selectedAttrs).length > 0
            ? Object.values(selectedAttrs).filter(Boolean).join(' / ')
            : [variant?.color || variant?.colorName, variant?.size || variant?.shoeSize, variant?.storage, variant?.ram, variant?.shade, variant?.volume, variant?.material, variant?.model].filter(Boolean).join(' / ')
        );

        const itemObj: any = {
          productId: i.productId,
          name: i.product.name,
          price: finalPrice,
          mrp: variant?.mrp || i.product.mrp || i.product.price,
          quantity: i.quantity,
          image: variant?.image || variant?.images?.[0] || i.product.images?.[0] || '',
          gst: i.product.gst || 0,
          enableGst: i.product.enableGst !== false
        };
        if (i.variantId) {
          itemObj.variantId = i.variantId;
          itemObj.selectedVariant = variantTitle || i.variantId;
          itemObj.selectedAttributes = selectedAttrs;
          if (variant?.sku) itemObj.sku = variant.sku;
        }
        return itemObj;
      }),
      subtotal: cartTotal,
      shipping: deliveryCharge,
      deliveryCharge,
      codFee,
      total: grandTotal,
      status: 'pending',
      paymentStatus: paymentMethod === 'cod' ? 'pending' : (payResult.verified ? 'paid' : 'pending'),
      paymentMethod: paymentMethod === 'cod' ? 'cod' : (payResult.method || paymentMethod),
      address: selectedAddress,
      createdAt: new Date().toISOString(),
      statusHistory: [
        {
          status: 'pending',
          timestamp: new Date().toISOString(),
          message: 'Order placed successfully',
          location: selectedAddress.city || 'Unknown'
        }
      ]
    };

    if (payResult.paymentId) rawOrder.paymentReference = payResult.paymentId;
    if (payResult.orderId) rawOrder.razorpayOrderId = payResult.orderId;
    if (payResult.paymentId) rawOrder.razorpayPaymentId = payResult.paymentId;
    if (payResult.signature) rawOrder.razorpaySignature = payResult.signature;
    if (payResult.verified) rawOrder.paymentVerified = true;

    try {
      const uniqueId = await generateUniqueOrderId();
      rawOrder.customOrderId = uniqueId;
      const newOrder = sanitizeFirestoreData(rawOrder);
      await setDoc(doc(db, 'orders', uniqueId), newOrder);

      // Update inventory stock according to existing inventory logic
      try {
        for (const item of items) {
          const prodRef = doc(db, 'products', item.productId);
          const prodSnap = await getDoc(prodRef);
          if (prodSnap.exists()) {
            const pData = prodSnap.data();
            const updates: any = {};
            if (item.variantId && pData.variants && Array.isArray(pData.variants)) {
              const updatedVariants = pData.variants.map((v: any) => {
                if (v.id === item.variantId) {
                  return { ...v, stock: Math.max(0, (v.stock || 0) - item.quantity) };
                }
                return v;
              });
              updates.variants = updatedVariants;
              const totalStock = updatedVariants.reduce((sum: number, v: any) => sum + (v.stock || 0), 0);
              updates.stock = totalStock;
              updates.inStock = totalStock > 0;
              if (totalStock === 0) updates.status = 'out_of_stock';
            } else {
              const currentStock = pData.stock || 0;
              const updatedStock = Math.max(0, currentStock - item.quantity);
              updates.stock = updatedStock;
              updates.inStock = updatedStock > 0;
              if (updatedStock === 0) updates.status = 'out_of_stock';
            }
            await updateDoc(prodRef, updates);
          }
        }
      } catch (stockErr) {
        console.warn('Mobile inventory stock update warning:', stockErr);
      }

      // Dispatch order confirmation push & in-app notification
      try {
        await NotificationEngine.notifyOrderConfirmed({ id: uniqueId, ...newOrder } as Order);
      } catch (notifErr) {
        console.warn('Failed to send mobile order confirmation notification:', notifErr);
      }

      if (user && selectedAddress.street) {
        const isDuplicate = user.addresses?.some(
          a => a.street === selectedAddress.street && a.house === selectedAddress.house && a.city === selectedAddress.city && a.zip === selectedAddress.zip
        );
        if (!isDuplicate) {
          try {
            const userRef = doc(db, 'users', user.uid);
            await updateDoc(userRef, {
              addresses: arrayUnion(selectedAddress),
              ...(!user.address ? { address: selectedAddress } : {})
            });
          } catch (addrErr) {
            console.warn('Failed to sync address to user profile:', addrErr);
          }
        }
      }

      clearCart();
      toast.success("Your order has been placed successfully.");
      navigate('/order-success', { state: { orderId: uniqueId, customId: uniqueId, order: { id: uniqueId, ...newOrder } } });
    } catch (err) {
      console.error("Failed to place order:", err);
      toast.error("Unable to place your order.");
    } finally {
      setIsPlacingOrder(false);
    }
  };

  return (
    <div className="min-h-screen bg-white pb-44 font-sans select-none p-3 space-y-4">
      {/* Checkout Title Header */}
      <div className="py-2 flex items-center justify-between border-b border-gray-200/60">
        <div>
          <h2 className="text-sm font-black text-gray-900">Checkout & Payment</h2>
          <p className="text-[10px] text-gray-500 font-bold">Fast & Encrypted Delivery</p>
        </div>
        <ShieldCheck className="w-5 h-5 text-emerald-600" />
      </div>

      {/* Step 1: Delivery Address */}
      <div className="py-2 space-y-2 border-b border-gray-200/60">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-black text-gray-800 uppercase tracking-wider">
            <MapPin className="w-4 h-4 text-emerald-600" />
            <span>Delivery Address</span>
          </div>
          <button
            type="button"
            onClick={() => setShowLocationPickerModal(true)}
            className="text-[11px] font-black text-emerald-700 bg-emerald-50 px-3 py-1 rounded-full flex items-center gap-1 border border-emerald-200"
          >
            Change Address
          </button>
        </div>

        {selectedAddress.street || selectedAddress.house ? (
          <div className="p-3 bg-white/80 rounded-xl border border-gray-200/80 text-xs space-y-1">
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-gray-900">{selectedAddress.fullName}</span>
              <span className="text-[9px] font-black uppercase bg-gray-100 text-gray-600 px-1.5 py-0.2 rounded">
                {selectedAddress.label || 'Home'}
              </span>
            </div>
            <p className="text-gray-700 font-medium">{selectedAddress.house}, {selectedAddress.street}</p>
            <p className="text-gray-500 font-medium">{selectedAddress.city}, {selectedAddress.state} - {selectedAddress.zip}</p>
            <p className="text-gray-700 font-bold">Phone: {selectedAddress.phone}</p>
          </div>
        ) : (
          <div className="text-center py-3 bg-white/60 rounded-xl border border-dashed border-gray-300 space-y-2">
            <p className="text-xs text-gray-500 font-bold">No delivery address selected.</p>
            <button
              onClick={() => setShowLocationPickerModal(true)}
              className="px-4 py-1.5 bg-emerald-600 text-white rounded-xl text-xs font-black uppercase"
            >
              Select Delivery Address
            </button>
          </div>
        )}

        {/* Contact Phone Field */}
        <div className="pt-2 space-y-1">
          <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 flex items-center gap-1">
            <Phone className="w-3 h-3 text-emerald-800" /> Phone Number
          </label>
          <input
            type="tel"
            maxLength={10}
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value.replace(/\D/g, ''))}
            placeholder="10-digit mobile number"
            className="w-full bg-white border border-gray-200 h-10 rounded-xl px-3 text-xs font-bold text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
      </div>

      {/* Step 2: Payment Method Selector */}
      <div className="py-2 space-y-3 border-b border-gray-200/60">
        <div className="flex items-center gap-1.5 text-xs font-black text-gray-800 uppercase tracking-wider">
          <CreditCard className="w-4 h-4 text-emerald-600" />
          <span>Select Payment Option</span>
        </div>

        <div className="space-y-2">
          {(() => {
            const isCodAvailableForCart = items.every(i => i.product.isCodAllowed !== false);
            const options = [
              ...(isCodAvailableForCart ? [{ id: 'cod', title: 'Cash on Delivery (COD)', sub: 'Pay cash upon delivery', icon: Banknote, tag: 'Popular' }] : []),
              { id: 'upi', title: 'UPI Payment', sub: 'GPay, PhonePe, Paytm, BHIM', icon: CreditCard, tag: 'Instant' },
              { id: 'razorpay', title: 'Credit / Debit Card / NetBanking', sub: 'Razorpay Secure Checkout', icon: CreditCard, tag: 'Secure' },
            ];

            return options.map((pm) => (
              <div
                key={pm.id}
                onClick={() => setPaymentMethod(pm.id as any)}
                className={`p-3 rounded-xl border text-xs transition-all flex items-center justify-between cursor-pointer ${paymentMethod === pm.id
                  ? 'bg-blue-50/80 border-blue-400 ring-2 ring-blue-500/20'
                  : 'bg-white border-gray-200'
                  }`}
              >
                <div className="flex items-center gap-3">
                  <div className={`p-2 rounded-lg ${paymentMethod === pm.id ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-600'
                    }`}>
                    <pm.icon className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-extrabold text-gray-900">{pm.title}</span>
                      <span className={`text-[8px] font-black uppercase px-1.5 py-0.2 rounded ${paymentMethod === pm.id ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-600'
                        }`}>
                        {pm.tag}
                      </span>
                    </div>
                    <p className="text-[10px] font-medium text-gray-500">{pm.sub}</p>
                  </div>
                </div>

                {paymentMethod === pm.id && (
                  <CheckCircle2 className="w-5 h-5 shrink-0 text-blue-600" />
                )}
              </div>
            ));
          })()}
        </div>
      </div>

      {/* Step 3: Order Items Summary */}
      <div className="py-2 space-y-2 border-b border-gray-200/60">
        <h3 className="text-xs font-black text-gray-800 uppercase tracking-wider">
          Order Items ({items.length})
        </h3>
        <div className="divide-y divide-gray-100/80">
          {items.map((item) => {
            const variant = item.variantId ? item.product.variants?.find(v => v.id === item.variantId) : null;
            const basePrice = (variant?.price && variant.price > 0) ? variant.price : (item.product.discountPrice || item.product.price);
            const unitPrice = (variant?.price && variant.price > 0) ? variant.price : (basePrice + (variant?.extraPrice || 0));
            return (
              <div key={`${item.productId}-${item.variantId || 'base'}`} className="py-2 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={variant?.image || variant?.images?.[0] || item.product.images?.[0] || 'https://via.placeholder.com/40'}
                    alt={item.product.name}
                    className="w-8 h-8 rounded-lg object-cover border border-gray-200 shrink-0"
                  />
                  <span className="font-bold text-gray-900 truncate max-w-[170px]">{item.product.name}</span>
                  <span className="text-gray-400 font-semibold">x{item.quantity}</span>
                </div>
                <span className="font-extrabold text-gray-900">
                  ₹{(unitPrice * item.quantity).toLocaleString()}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Step 4: Final Price Breakdown */}
      <div className="py-2 space-y-2 text-xs">
        <h3 className="text-xs font-black text-gray-800 uppercase tracking-wider border-b border-gray-200/60 pb-1.5">
          Price Details
        </h3>
        <div className="flex justify-between text-gray-600">
          <span>Total MRP ({items.length} items)</span>
          <span className="font-bold text-gray-900">₹{totalMRP.toLocaleString()}</span>
        </div>
        <div className="flex justify-between text-emerald-700">
          <span>Discount</span>
          <span className="font-bold">{discount > 0 ? `-₹${discount.toLocaleString()}` : '₹0'}</span>
        </div>
        <div className="flex justify-between text-gray-600">
          <span>After Discount</span>
          <span className="font-bold text-gray-900">₹{cartTotal.toLocaleString()}</span>
        </div>
        <div className="flex justify-between text-gray-600">
          <span>Delivery Charges</span>
          {deliveryCharge === 0 ? (
            <span className="font-black text-emerald-600 uppercase">FREE</span>
          ) : (
            <span className="font-bold text-gray-900">₹{deliveryCharge}</span>
          )}
        </div>
        {paymentMethod === 'cod' && isCodAvailableForCart && (
          <div className="flex justify-between text-gray-600">
            <span>COD Fee</span>
            <span className="font-bold text-gray-900">₹{codFee}</span>
          </div>
        )}
        <div className="pt-2 border-t border-gray-200/60 flex justify-between items-baseline text-sm font-black">
          <span className="text-gray-900">Total Price</span>
          <span className="text-emerald-700">₹{grandTotal.toLocaleString()}</span>
        </div>
      </div>

      {/* Fixed Sticky Place Order Bar */}
      <div className="fixed bottom-[calc(60px+env(safe-area-inset-bottom,0px))] left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-yellow-100 p-3 shadow-lg flex items-center justify-between max-w-md mx-auto">
        <div>
          <span className="text-[10px] font-black uppercase text-gray-400">Total Payable</span>
          <p className="text-base font-black text-gray-900">₹{grandTotal.toLocaleString()}</p>
        </div>

        <button
          disabled={isPlacingOrder}
          onClick={handlePlaceOrder}
          className="px-6 py-3.5 bg-gradient-to-r from-emerald-600 to-emerald-700 text-white rounded-2xl text-xs font-black uppercase tracking-wider shadow-md flex items-center gap-2 disabled:opacity-50 active:scale-95"
        >
          {isPlacingOrder ? 'Placing Order...' : 'Place Order Now'} <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Add Address Modal */}
      <AnimatePresence>
        {showAddressModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
            <motion.form
              onSubmit={handleSaveNewAddress}
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-5 max-w-sm w-full shadow-2xl space-y-3"
            >
              <h3 className="text-base font-black text-gray-900">Add Delivery Address</h3>

              <input
                type="text"
                placeholder="Full Name"
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                className="w-full bg-gray-50 border border-gray-200 h-10 rounded-xl px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <input
                type="tel"
                maxLength={10}
                placeholder="Phone Number"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="w-full bg-gray-50 border border-gray-200 h-10 rounded-xl px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <input
                type="text"
                placeholder="Flat / House No. / Building"
                value={newHouse}
                onChange={(e) => setNewHouse(e.target.value)}
                className="w-full bg-gray-50 border border-gray-200 h-10 rounded-xl px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <input
                type="text"
                placeholder="Street / Area / Colony"
                value={newStreet}
                onChange={(e) => setNewStreet(e.target.value)}
                className="w-full bg-gray-50 border border-gray-200 h-10 rounded-xl px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="City"
                  value={newCity}
                  onChange={(e) => setNewCity(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 h-10 rounded-xl px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <input
                  type="text"
                  placeholder="PIN Code"
                  maxLength={6}
                  value={newZip}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setNewZip(val);
                    if (val.length === 6) {
                      lookupZipcode(val, 'India').then((info) => {
                        setNewZip(val);
                        if (info.area || info.city) setNewStreet(info.area || info.city);
                        if (info.city) setNewCity(info.city);
                        if (info.state) setNewState(info.state);
                        toast.success(`Location detected: ${info.area || info.city}, ${info.state}`);
                      }).catch((err) => {
                        toast.error(err.message || 'Invalid pincode');
                      });
                    }
                  }}
                  className="w-full bg-gray-50 border border-gray-200 h-10 rounded-xl px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddressModal(false)}
                  className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-xl text-xs font-bold uppercase"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-emerald-600 text-white rounded-xl text-xs font-black uppercase"
                >
                  Save Address
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <LocationPickerModal
        isOpen={showLocationPickerModal}
        onClose={() => setShowLocationPickerModal(false)}
        onLocationSelect={(pin, addrStr, fullObj) => {
          if (fullObj) {
            const updated = [...addresses, fullObj];
            setAddresses(updated);
            setSelectedAddressIndex(updated.length - 1);
          }
        }}
      />
    </div>
  );
}

