import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import {
  Search, ShoppingCart, User, Heart, Menu, X, LogOut, LayoutDashboard,
  Mic, Camera, TrendingUp, History, ArrowRight, Bell, MapPin, ChevronDown, ChevronLeft, ChevronRight,
  Smartphone, Shirt, Laptop, Home as HomeIcon, Sparkles, Tv, Percent, Loader2, Tag, Globe
} from 'lucide-react';
import { useAuthStore, useCartStore, useCategoryStore, useSettingsStore } from '../../backend/store';
import { useLanguage } from '../../shared/translations/LanguageContext';
import { useLocationStore, formatHeaderAddress } from '../../shared/utilities/useLocationStore';
import { auth, db, handleFirestoreError, OperationType } from '../../backend/firebase/firebase';
import { collection, addDoc, query, where, orderBy, onSnapshot, updateDoc, doc } from 'firebase/firestore';
import { motion, AnimatePresence } from 'motion/react';
import Logo from './Logo';
import CameraSearchModal from './CameraSearchModal';
import LocationPickerModal from './LocationPickerModal';
import { getCategorySlug, getProductSlug, createSlug } from '../../shared/utilities/slug';
import CategoryLogo, { renderCategoryFallbackIcon } from '../../shared/components/CategoryLogo';
import toast from 'react-hot-toast';
import CustomerNotificationPreferencesModal from '../../shared/components/CustomerNotificationPreferencesModal';
import { PushService } from '../../backend/services/pushService';
import { getRecentSearches, addRecentSearch, removeRecentSearch as removeSearchFromHistory, clearRecentSearches, SEARCH_HISTORY_UPDATED_EVENT } from '../../shared/utilities/searchHistoryUtils';
import { searchApiClient } from '../../services/searchApiClient';
import { SuggestionItem } from '../../backend/search/searchTypes';

function highlightMatchingText(text: string, query: string) {
  if (!query || !query.trim() || !text) return text;
  const terms = query.trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return text;
  const escaped = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, i) =>
        regex.test(part) ? (
          <span key={i} className="text-primary font-black underline decoration-primary/40">
            {part}
          </span>
        ) : (
          part
        )
      )}
    </>
  );
}

export default function Navbar() {
  const { language, openLanguageModal, languages } = useLanguage();
  const currentLangOption = languages.find((l) => l.code === language) || languages[0];
  const { settings } = useSettingsStore();
  const { categories: CATEGORIES, loading: catsLoading } = useCategoryStore();
  const navCategories = [
    {
      id: 'for-you',
      name: 'For You',
      color: '#059669',
      icon: 'sparkles',
      slug: 'for-you'
    },
    ...CATEGORIES.filter(c => c.id !== 'all-deals' && (c.isVisible ?? true))
  ];
  const { user } = useAuthStore();
  const { items } = useCartStore();
  const { selectedAddress, initLocation } = useLocationStore();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [isCameraSearchOpen, setIsCameraSearchOpen] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const navCategoryScrollRef = useRef<HTMLDivElement>(null);

  const scrollNavCategoryLeft = () => {
    if (navCategoryScrollRef.current) {
      navCategoryScrollRef.current.scrollBy({ left: -250, behavior: 'smooth' });
    }
  };

  const scrollNavCategoryRight = () => {
    if (navCategoryScrollRef.current) {
      navCategoryScrollRef.current.scrollBy({ left: 250, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    initLocation();
  }, [user?.uid, user?.addresses?.length]);
  const location = useLocation();

  // Determine the currently active top-level category from the URL pathname (Strict Single Selection)
  const currentActiveCategorySlug = useMemo(() => {
    if (location.pathname === '/' || location.pathname === '/for-you') {
      return 'for-you';
    }
    const catMatch = location.pathname.match(/^\/(?:category|categories)\/([^\/]+)/);
    if (catMatch && catMatch[1]) {
      return decodeURIComponent(catMatch[1]);
    }
    return null;
  }, [location.pathname]);

  const getCategoryIcon = (cat: any) => {
    const catName = typeof cat === 'string' ? cat : (cat?.name || '');
    const catIcon = typeof cat === 'string' ? cat : (cat?.icon || '');
    return renderCategoryFallbackIcon(catName, catIcon, 'w-4 h-4', false);
  };

  // Sync search query with URL params
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const q = params.get('q');
    if (location.pathname === '/' || !q) {
      setSearchQuery('');
    } else {
      setSearchQuery(q);
    }
  }, [location]);

  const [showPreferencesModal, setShowPreferencesModal] = useState(false);

  // Fetch Notifications
  useEffect(() => {
    if (!user) {
      setNotifications([]);
      return;
    }
    PushService.registerDevice(user.uid);

    const q = query(
      collection(db, 'user_notifications'),
      where('userId', 'in', [user.uid, 'all']),
      orderBy('createdAt', 'desc')
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const notifs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setNotifications(notifs);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'user_notifications', false);
    });
    return () => unsubscribe();
  }, [user?.uid]);

  const markNotificationAsRead = async (id: string) => {
    try {
      await updateDoc(doc(db, 'user_notifications', id), { read: true });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `user_notifications/${id}`, false);
    }
  };

  const markAllAsRead = async () => {
    const unread = notifications.filter(n => !n.read);
    for (const n of unread) {
      await markNotificationAsRead(n.id);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  useEffect(() => {
    const loadRecent = () => {
      setRecentSearches(getRecentSearches(10));
    };
    loadRecent();
    window.addEventListener('storage', loadRecent);
    window.addEventListener(SEARCH_HISTORY_UPDATED_EVENT, loadRecent);
    return () => {
      window.removeEventListener('storage', loadRecent);
      window.removeEventListener(SEARCH_HISTORY_UPDATED_EVENT, loadRecent);
    };
  }, [isSearchFocused]);

  const logSearch = async (queryStr: string, type: 'text' | 'voice' | 'visual') => {
    try {
      await addDoc(collection(db, 'searchAnalytics'), {
        query: queryStr,
        type,
        timestamp: new Date().toISOString(),
        userId: user?.uid || null
      });
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, 'searchAnalytics', false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const queryStr = searchQuery.trim();
    if (!queryStr) {
      if (location.pathname === '/products') {
        const params = new URLSearchParams(location.search);
        if (params.get('q')) {
          params.delete('q');
          navigate(`/products?${params.toString()}`);
        }
      } else {
        toast.warning('Please enter a search keyword.');
      }
      setIsMenuOpen(false);
      return;
    }
    if (queryStr) {
      logSearch(queryStr, 'text');
      // Save to recent searches (auto-expires after 24h)
      const updated = addRecentSearch(queryStr, 10);
      setRecentSearches(updated);

      // Check if search query is an exact 12-digit Product Code, SKU, or ID match via Search API
      try {
        const lookup = await searchApiClient.search({ q: queryStr, limit: 1 });
        if (lookup.exactMatch && lookup.products.length > 0) {
          const exactMatch = lookup.products[0];
          const slug = getProductSlug(exactMatch);
          navigate(`/products/${slug}`);
          setIsSearchFocused(false);
          searchInputRef.current?.blur();
          setIsMenuOpen(false);
          return;
        }
      } catch (err) {
        console.warn("Exact lookup check fallback:", err);
      }

      navigate(`/products?q=${encodeURIComponent(queryStr)}`);
      setIsSearchFocused(false);
      searchInputRef.current?.blur();
      setIsMenuOpen(false);
    } else if (location.pathname === '/products') {
      const params = new URLSearchParams(location.search);
      if (params.get('q')) {
        params.delete('q');
        navigate(`/products?${params.toString()}`);
      }
      setIsMenuOpen(false);
    }
  };

  const clearSearch = () => {
    setSearchQuery('');
    if (location.pathname === '/products') {
      const params = new URLSearchParams(location.search);
      if (params.get('q')) {
        params.delete('q');
        navigate(`/products?${params.toString()}`);
      }
    }
    searchInputRef.current?.focus();
  };

  const [isListening, setIsListening] = useState(false);
  const [suggestedCategories, setSuggestedCategories] = useState<typeof CATEGORIES>([]);
  const [productSuggestions, setProductSuggestions] = useState<SuggestionItem[]>([]);
  const [brandSuggestions, setBrandSuggestions] = useState<SuggestionItem[]>([]);
  const [popularSuggestions, setPopularSuggestions] = useState<SuggestionItem[]>([]);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState<number>(-1);
  const [isSuggestLoading, setIsSuggestLoading] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  // Fetch dynamic popular / trending searches when search bar is focused with empty query
  useEffect(() => {
    if (isSearchFocused && searchQuery.trim().length === 0) {
      searchApiClient.getPopular(6)
        .then(res => {
          setPopularSuggestions(res.popular || res.suggestions || []);
        })
        .catch(() => {});
    }
  }, [isSearchFocused, searchQuery]);

  useEffect(() => {
    const qStr = searchQuery.trim();
    setActiveSuggestionIndex(-1);
    setSuggestError(null);

    if (qStr.length === 0) {
      setSuggestedCategories([]);
      setProductSuggestions([]);
      setBrandSuggestions([]);
      setIsSuggestLoading(false);
      return;
    }

    const filtered = CATEGORIES.filter(cat =>
      cat.name.toLowerCase().includes(qStr.toLowerCase()) ||
      cat.id.toLowerCase().includes(qStr.toLowerCase())
    ).slice(0, 3);
    setSuggestedCategories(filtered);

    setIsSuggestLoading(true);
    let isCurrent = true;

    const timer = setTimeout(() => {
      searchApiClient.suggest(qStr, 8)
        .then(res => {
          if (isCurrent) {
            const allItems = res.suggestions || [];
            setProductSuggestions(res.products || allItems.filter(s => s.type === 'product'));
            setBrandSuggestions(res.brands || allItems.filter(s => s.type === 'brand'));
            const catItems = res.categories || allItems.filter(s => s.type === 'category');
            if (catItems.length > 0) {
              // Map catalog category items into matching objects if available
              const matchedCats = catItems.map(c => {
                const found = CATEGORIES.find(cat => cat.name.toLowerCase() === c.title.toLowerCase());
                return found || { id: c.id, name: c.title, slug: c.title.toLowerCase().replace(/\s+/g, '-'), icon: '' };
              });
              setSuggestedCategories(matchedCats as any);
            }
            setPopularSuggestions(res.popular || allItems.filter(s => s.type === 'query'));
            setIsSuggestLoading(false);
          }
        })
        .catch(err => {
          if (isCurrent) {
            console.warn('[Navbar] Suggestions error:', err);
            setProductSuggestions([]);
            setBrandSuggestions([]);
            setSuggestError('Failed to load suggestions');
            setIsSuggestLoading(false);
          }
        });
    }, 200);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [searchQuery, CATEGORIES]);

  // Unified list of all currently displayed suggestions for keyboard navigation
  const navigableSuggestions = useMemo(() => {
    const list: { type: 'query' | 'product' | 'category' | 'brand'; title: string; link?: string; slug?: string; id: string }[] = [];
    if (searchQuery.trim().length > 0) {
      popularSuggestions.forEach(p => list.push({ type: 'query', title: p.title, id: p.id }));
      productSuggestions.forEach(pr => list.push({ type: 'product', title: pr.title, slug: pr.slug, id: pr.id, link: `/products/${pr.slug || pr.id}` }));
      suggestedCategories.forEach(c => list.push({ type: 'category', title: c.name, id: c.id, link: `/categories/${getCategorySlug(c)}` }));
      brandSuggestions.forEach(b => list.push({ type: 'brand', title: b.title, id: b.id, link: `/products?brand=${encodeURIComponent(b.title)}` }));
    }
    return list;
  }, [searchQuery, popularSuggestions, productSuggestions, suggestedCategories, brandSuggestions]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const totalItems = navigableSuggestions.length;
    if (!isSearchFocused || totalItems === 0) {
      if (e.key === 'Escape') {
        setIsSearchFocused(false);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveSuggestionIndex(prev => (prev + 1 >= totalItems ? 0 : prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSuggestionIndex(prev => (prev - 1 < 0 ? totalItems - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsSearchFocused(false);
      setActiveSuggestionIndex(-1);
    } else if (e.key === 'Enter') {
      if (activeSuggestionIndex >= 0 && activeSuggestionIndex < totalItems) {
        e.preventDefault();
        const selected = navigableSuggestions[activeSuggestionIndex];
        setIsSearchFocused(false);
        setActiveSuggestionIndex(-1);
        if (selected.type === 'query') {
          setSearchQuery(selected.title);
          addRecentSearch(selected.title, 10);
          navigate(`/products?q=${encodeURIComponent(selected.title)}`);
        } else if (selected.link) {
          navigate(selected.link);
        }
      }
    }
  };

  const startVoiceSearch = async () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error("Speech recognition is not supported in this browser.");
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setIsListening(true);
      toast('Listening...', { icon: '🎤', id: 'voice-search' });
    };

    recognition.onresult = (event: any) => {
      const transcript = event.results[0][0].transcript;
      setSearchQuery(transcript);
      toast.success(`Heard: "${transcript}"`, { id: 'voice-search' });
      logSearch(transcript, 'voice');
      const updated = addRecentSearch(transcript, 10);
      setRecentSearches(updated);
      navigate(`/products?q=${encodeURIComponent(transcript)}`);
      setIsSearchFocused(false);
    };

    recognition.onerror = (event: any) => {
      if (event.error !== 'no-speech') {
        toast.error("Speech recognition error: " + event.error, { id: 'voice-search' });
      } else {
        toast.dismiss('voice-search');
      }
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognition.start();
  };

  const removeRecentSearch = (e: React.MouseEvent, search: string) => {
    e.stopPropagation();
    const updated = removeSearchFromHistory(search);
    setRecentSearches(updated);
  };

  const clearRecentHistory = (e: React.MouseEvent) => {
    e.stopPropagation();
    clearRecentSearches();
    setRecentSearches([]);
  };

  const cartCount = items.reduce((acc, item) => acc + item.quantity, 0);

  const isHomePage = location.pathname === '/' || location.pathname === '/mobile' || location.pathname === '/mobile-home' || location.pathname === '/home-mobile';

  return (
    <nav className={`sticky top-0 z-50 bg-white shadow-sm border-b border-gray-100 ${isHomePage ? 'hidden md:block' : ''}`}>
      {/* Top Header Bar */}
      <div className="bg-white border-b border-gray-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            <div className={`${isMenuOpen ? 'hidden' : 'flex'} sm:flex transition-all duration-300`}>
              <Link to="/" className="hover:opacity-80 transition-opacity">
                <Logo className="scale-75 sm:scale-100 origin-left" />
              </Link>
            </div>

            {/* Search Bar & Address Selector Container */}
            <div className="flex flex-1 max-w-4xl mx-2 sm:mx-4 lg:mx-8 items-center gap-2 sm:gap-3 min-w-0">
              {/* Search Bar - Responsive and Wide */}
              <div className="flex-1 relative group items-center min-w-0">
                <form onSubmit={handleSearch} className="w-full relative flex items-center">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <Search className={`h-4 w-4 transition-colors ${isSearchFocused ? 'text-primary' : 'text-gray-400'}`} />
                  </div>
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder="Search products, brands & more"
                    className={`block w-full bg-white border rounded-full py-2.5 lg:py-3 pl-10 pr-28 sm:pr-32 text-sm placeholder-gray-400 focus:outline-none focus:ring-4 focus:ring-primary/5 transition-all duration-300 shadow-sm ${
                      isSearchFocused ? 'border-primary shadow-md' : 'border-gray-200'
                    }`}
                    value={searchQuery}
                    onFocus={() => setIsSearchFocused(true)}
                    onBlur={() => setTimeout(() => setIsSearchFocused(false), 200)}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={handleKeyDown}
                  />

                  {/* Right Action Buttons (Clear, Mic, Camera, Submit) */}
                  <div className="absolute right-1.5 inset-y-0 flex items-center gap-0.5 sm:gap-1">
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={clearSearch}
                        className="w-7 h-7 flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-gray-100 rounded-full transition-colors"
                        aria-label="Clear search"
                        title="Clear search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {settings.enableVoiceSearch && (
                      <button
                        type="button"
                        onClick={startVoiceSearch}
                        className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors ${
                          isListening
                            ? 'text-rose-500 bg-rose-50 animate-pulse'
                            : 'text-gray-400 hover:text-primary hover:bg-gray-100'
                        }`}
                        title={isListening ? "Listening..." : "Voice Search"}
                        aria-label="Voice Search"
                      >
                        <Mic className="w-4 h-4" />
                      </button>
                    )}

                    {settings.enableVisualSearch && (
                      <button
                        type="button"
                        onClick={() => setIsCameraSearchOpen(true)}
                        className="w-7 h-7 flex items-center justify-center rounded-full text-gray-400 hover:text-primary hover:bg-gray-100 transition-colors"
                        title="Visual Search"
                        aria-label="Visual Search"
                      >
                        <Camera className="w-4 h-4" />
                      </button>
                    )}

                    <button
                      type="submit"
                      className="w-8 h-8 flex items-center justify-center bg-primary text-white rounded-full hover:bg-primary-hover transition-all duration-200 shadow-sm active:scale-95 shrink-0"
                      aria-label="Submit search"
                      title="Search"
                    >
                      <Search className="w-4 h-4" />
                    </button>
                  </div>
                </form>

                {/* Search Suggestions Dropdown */}
                <AnimatePresence>
                  {isSearchFocused && (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 10 }}
                      className="absolute top-full left-0 right-0 mt-2 bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden z-50 p-4"
                    >
                      <div className="flex flex-col gap-5">
                        {/* Autocomplete View States */}
                        {searchQuery.length > 0 && isSuggestLoading && productSuggestions.length === 0 && suggestedCategories.length === 0 && (
                          <div className="flex items-center justify-center gap-2.5 py-6 text-gray-400 bg-gray-50/50 rounded-2xl border border-gray-100">
                            <Loader2 className="w-4 h-4 animate-spin text-primary" />
                            <span className="text-xs font-semibold text-gray-500">Searching suggestions...</span>
                          </div>
                        )}

                        {searchQuery.length > 0 && !isSuggestLoading && suggestError && (
                          <div className="py-4 px-3 text-center bg-rose-50/50 rounded-2xl border border-rose-100 text-rose-600 text-xs font-medium">
                            Failed to fetch live suggestions. Press Enter to search full catalog.
                          </div>
                        )}

                        {searchQuery.length > 0 && !isSuggestLoading && !suggestError && productSuggestions.length === 0 && suggestedCategories.length === 0 && brandSuggestions.length === 0 && popularSuggestions.length === 0 && (
                          <div className="py-6 px-4 text-center bg-gray-50/50 rounded-2xl border border-gray-100">
                            <Search className="w-6 h-6 text-gray-300 mx-auto mb-1.5" />
                            <p className="text-xs font-bold text-gray-700">No suggestions for "{searchQuery}"</p>
                            <p className="text-[11px] text-gray-400 mt-0.5">Press Enter to search full product catalog</p>
                          </div>
                        )}

                        {/* Dynamic Related & Budget Query Suggestions */}
                        {popularSuggestions.length > 0 && searchQuery.length > 0 && (
                          <div className="bg-gray-50/50 rounded-2xl p-3">
                            <div className="flex items-center gap-2 mb-2 px-1">
                              <Sparkles className="w-4 h-4 text-emerald-600" />
                              <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Suggested Searches</span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {popularSuggestions.map((queryItem, pIdx) => {
                                const isSelected = activeSuggestionIndex === pIdx;
                                return (
                                  <button
                                    key={queryItem.id}
                                    type="button"
                                    onClick={() => {
                                      setSearchQuery(queryItem.title);
                                      addRecentSearch(queryItem.title, 10);
                                      navigate(`/products?q=${encodeURIComponent(queryItem.title)}`);
                                      setIsSearchFocused(false);
                                    }}
                                    onMouseEnter={() => setActiveSuggestionIndex(pIdx)}
                                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border shadow-sm transition-all active:scale-95 cursor-pointer ${
                                      isSelected
                                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300 ring-2 ring-emerald-500/30'
                                        : 'bg-white hover:bg-emerald-50 text-gray-800 hover:text-emerald-700 border-gray-100'
                                    }`}
                                  >
                                    <Search className="w-3 h-3 text-emerald-600 shrink-0" />
                                    <span>{queryItem.title}</span>
                                    {queryItem.title.includes('under') && (
                                      <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded-full font-black">Budget</span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Live Product Suggestions */}
                        {productSuggestions.length > 0 && searchQuery.length > 0 && (
                          <div className="bg-gray-50/50 rounded-2xl p-3">
                            <div className="flex items-center gap-2 mb-3 px-1">
                              <Search className="w-4 h-4 text-primary" />
                              <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Matching Products</span>
                            </div>
                            <div className="grid grid-cols-1 gap-1">
                              {productSuggestions.map((item, idx) => {
                                const globalIdx = popularSuggestions.length + idx;
                                const isSelected = activeSuggestionIndex === globalIdx;
                                return (
                                  <Link
                                    key={item.id}
                                    to={`/products/${item.slug || item.id}`}
                                    onClick={() => {
                                      setIsSearchFocused(false);
                                      setActiveSuggestionIndex(-1);
                                    }}
                                    onMouseEnter={() => setActiveSuggestionIndex(globalIdx)}
                                    className={`flex items-center justify-between p-2.5 rounded-xl transition-all group/item shadow-sm border ${
                                      isSelected
                                        ? 'bg-primary/10 border-primary/30 ring-1 ring-primary/20'
                                        : 'hover:bg-white border-transparent hover:border-gray-100'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      {item.imageUrl ? (
                                        <img src={item.imageUrl} alt="" className="w-9 h-9 object-cover rounded-lg border border-gray-100 shrink-0" />
                                      ) : (
                                        <div className="w-9 h-9 bg-gray-100 rounded-lg flex items-center justify-center shrink-0">
                                          <Search className="w-4 h-4 text-gray-400" />
                                        </div>
                                      )}
                                      <div className="truncate min-w-0">
                                        <p className="text-sm font-bold text-gray-800 group-hover/item:text-primary truncate">
                                          {highlightMatchingText(item.title, searchQuery)}
                                        </p>
                                        {item.subtitle && <p className="text-xs text-gray-400 truncate">{item.subtitle}</p>}
                                      </div>
                                    </div>
                                    {item.discountPrice ? (
                                      <span className="text-xs font-black text-primary shrink-0 ml-2">₹{item.discountPrice}</span>
                                    ) : item.price ? (
                                      <span className="text-xs font-black text-gray-700 shrink-0 ml-2">₹{item.price}</span>
                                    ) : null}
                                  </Link>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Category Suggestions */}
                        {suggestedCategories.length > 0 && searchQuery.length > 0 && (
                          <div className="bg-gray-50/50 rounded-2xl p-3">
                            <div className="flex items-center gap-2 mb-3 px-1">
                              <Sparkles className="w-4 h-4 text-amber-500" />
                              <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Suggested Categories</span>
                            </div>
                            <div className="grid grid-cols-1 gap-1">
                              {suggestedCategories.map((cat, cIdx) => {
                                const globalIdx = popularSuggestions.length + productSuggestions.length + cIdx;
                                const isSelected = activeSuggestionIndex === globalIdx;
                                return (
                                  <Link
                                    key={cat.id}
                                    to={`/categories/${getCategorySlug(cat)}`}
                                    onClick={() => {
                                      setIsSearchFocused(false);
                                      setActiveSuggestionIndex(-1);
                                    }}
                                    onMouseEnter={() => setActiveSuggestionIndex(globalIdx)}
                                    className={`flex items-center justify-between p-2.5 rounded-xl transition-all group/cat shadow-sm border ${
                                      isSelected
                                        ? 'bg-primary/10 border-primary/30 ring-1 ring-primary/20'
                                        : 'hover:bg-white border-transparent hover:border-gray-100'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3">
                                      <div className="p-2 bg-white rounded-lg group-hover/cat:bg-primary/5 transition-colors">
                                        {getCategoryIcon(cat.icon || '')}
                                      </div>
                                      <span className="text-sm font-bold text-gray-700 group-hover/cat:text-primary">
                                        {highlightMatchingText(cat.name, searchQuery)}
                                      </span>
                                    </div>
                                    <ArrowRight className="w-3.5 h-3.5 text-gray-300 group-hover/cat:text-primary transition-all -translate-x-1 group-hover/cat:translate-x-0 opacity-0 group-hover/cat:opacity-100" />
                                  </Link>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Brand Suggestions */}
                        {brandSuggestions.length > 0 && searchQuery.length > 0 && (
                          <div className="bg-gray-50/50 rounded-2xl p-3">
                            <div className="flex items-center gap-2 mb-3 px-1">
                              <Tag className="w-4 h-4 text-emerald-500" />
                              <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Matching Brands</span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {brandSuggestions.map((brand, bIdx) => {
                                const globalIdx = popularSuggestions.length + productSuggestions.length + suggestedCategories.length + bIdx;
                                const isSelected = activeSuggestionIndex === globalIdx;
                                return (
                                  <Link
                                    key={brand.id}
                                    to={`/products?brand=${encodeURIComponent(brand.title)}`}
                                    onClick={() => setIsSearchFocused(false)}
                                    onMouseEnter={() => setActiveSuggestionIndex(globalIdx)}
                                    className={`px-3 py-1.5 text-xs font-bold rounded-xl border shadow-sm transition-all ${
                                      isSelected
                                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300 ring-2 ring-emerald-500/30'
                                        : 'bg-white hover:bg-emerald-50 text-gray-800 hover:text-emerald-700 border-gray-100'
                                    }`}
                                  >
                                    {brand.title}
                                  </Link>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {recentSearches.length > 0 && (
                          <div>
                            <div className="flex items-center justify-between mb-3 px-2">
                              <div className="flex items-center gap-2">
                                <History className="w-4 h-4 text-primary" />
                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Recent Searches</span>
                              </div>
                              <button
                                onClick={clearRecentHistory}
                                className="text-[9px] font-black text-gray-400 hover:text-red-500 uppercase tracking-widest"
                              >
                                Clear All
                              </button>
                            </div>
                            <div className="flex flex-col gap-1">
                              {recentSearches.map((s, i) => (
                                <button
                                  key={i}
                                  onClick={() => {
                                    setSearchQuery(s);
                                    const updated = addRecentSearch(s, 10);
                                    setRecentSearches(updated);
                                    navigate(`/products?q=${encodeURIComponent(s)}`);
                                    setIsSearchFocused(false);
                                  }}
                                  className="flex items-center justify-between group/item p-3 hover:bg-gray-50 rounded-xl transition-all"
                                >
                                  <div className="flex items-center gap-3">
                                    <History className="w-3.5 h-3.5 text-gray-300 group-hover/item:text-primary" />
                                    <span className="text-sm font-medium text-gray-600 group-hover/item:text-gray-900">{s}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={(e) => removeRecentSearch(e, s)}
                                      className="p-1 hover:bg-red-50 hover:text-red-500 rounded-md transition-colors opacity-0 group-hover/item:opacity-100"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                    <ArrowRight className="w-3 h-3 text-gray-300 opacity-0 group-hover/item:opacity-100 transition-all -translate-x-2 group-hover/item:translate-x-0" />
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {popularSuggestions.length > 0 && searchQuery.length === 0 && (
                          <div>
                            <div className="flex items-center gap-2 mb-3 px-2">
                              <TrendingUp className="w-4 h-4 text-blue-500" />
                              <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Popular Searches</span>
                            </div>
                            <div className="flex flex-wrap gap-2 px-1">
                              {popularSuggestions.map((trend) => (
                                <button
                                  key={trend.id}
                                  onClick={() => {
                                    setSearchQuery(trend.title);
                                    const updated = addRecentSearch(trend.title, 10);
                                    setRecentSearches(updated);
                                    navigate(`/products?q=${encodeURIComponent(trend.title)}`);
                                    setIsSearchFocused(false);
                                  }}
                                  className="px-4 py-2 bg-gray-50 hover:bg-blue-50 hover:text-primary rounded-full text-xs font-medium text-gray-600 transition-all border border-gray-100 active:scale-95 cursor-pointer"
                                >
                                  {trend.title}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="border-t border-gray-100 pt-4">
                          <div className="flex items-center gap-2 mb-4 px-2">
                            <History className="w-4 h-4 text-gray-400" />
                            <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Popular Categories</span>
                          </div>
                          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                            {CATEGORIES.filter(c => c.isVisible ?? true).slice(0, 4).map(cat => (
                              <Link
                                key={cat.id}
                                to={`/categories/${getCategorySlug(cat)}`}
                                onClick={() => setIsSearchFocused(false)}
                                className="flex flex-col items-center gap-2 p-3 hover:bg-emerald-50/50 rounded-2xl transition-all group border border-gray-50"
                              >
                                <div className="w-12 h-12 bg-white rounded-xl flex items-center justify-center p-2 shadow-sm group-hover:scale-110 transition-transform">
                                  <CategoryLogo name={cat.name} icon={cat.icon} size="sm" />
                                </div>
                                <span className="text-[10px] font-black text-gray-700 uppercase tracking-widest text-center group-hover:text-emerald-700">{cat.name}</span>
                              </Link>
                            ))}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Desktop Delivery Address Selector NEXT TO Search Bar */}
              <button
                type="button"
                onClick={() => setIsLocationModalOpen(true)}
                className="hidden sm:flex items-center gap-2 px-3 py-2 bg-gray-50 hover:bg-emerald-50/70 border border-gray-200 hover:border-emerald-300 rounded-full transition-all text-left shrink-0 max-w-[170px] md:max-w-[200px] lg:max-w-[230px] group shadow-2xs cursor-pointer"
                title={formatHeaderAddress(selectedAddress)}
              >
                <MapPin className="w-4 h-4 text-emerald-600 shrink-0 fill-emerald-100 group-hover:scale-105 transition-transform" />
                <div className="flex flex-col min-w-0 leading-tight">
                  <span className="text-[9px] font-black text-gray-400 uppercase tracking-wider truncate">Deliver to</span>
                  <span className="text-xs font-bold text-gray-800 truncate">
                    {formatHeaderAddress(selectedAddress)}
                  </span>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-gray-400 group-hover:text-emerald-600 shrink-0 ml-auto transition-colors" />
              </button>
            </div>

            {/* Desktop Actions */}
            <div className="hidden md:flex items-center gap-6">
              {(user?.role === 'admin' || user?.role === 'super_admin') && (
                <Link to="/admin" className="text-gray-600 hover:text-primary flex items-center gap-1 transition-colors p-2 touch-target" aria-label="Admin Dashboard">
                  <LayoutDashboard className="w-5 h-5" />
                  <span className="text-sm font-medium">Admin</span>
                </Link>
              )}
              <Link to="/wishlist" className="text-gray-600 hover:text-rose-600 transition-colors relative p-2 touch-target flex items-center" aria-label="Wishlist">
                <Heart className="w-6 h-6" />
                {user?.wishlist && user.wishlist.length > 0 && (
                  <span className="absolute -top-1 -right-1 bg-rose-500 text-white text-[10px] font-bold rounded-full w-5 h-5 flex items-center justify-center border-2 border-white">
                    {user.wishlist.length > 99 ? '99+' : user.wishlist.length}
                  </span>
                )}
              </Link>
              <Link to="/cart" className="text-gray-600 hover:text-primary transition-colors relative p-2 touch-target flex items-center" aria-label="Cart">
                <ShoppingCart className="w-6 h-6" />
                {cartCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-primary text-white text-[10px] font-bold rounded-full w-5 h-5 flex items-center justify-center border-2 border-white">
                    {cartCount}
                  </span>
                )}
              </Link>

              {/* Desktop Notifications Dropdown */}
              {user && notifications.length > 0 && (
                <div className="relative">
                  <button
                    onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
                    className="text-gray-600 hover:text-primary transition-colors relative p-2 touch-target flex items-center"
                    aria-label="Notifications"
                  >
                    <Bell className="w-6 h-6" />
                    {notifications.filter(n => !n.read).length > 0 && (
                      <span className="absolute top-1.5 right-2 w-2.5 h-2.5 bg-red-500 rounded-full border-2 border-white animate-pulse" />
                    )}
                  </button>
                  <AnimatePresence>
                    {isNotificationsOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 10, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 10, scale: 0.95 }}
                        className="absolute right-0 mt-2 w-80 bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden z-50 flex flex-col max-h-[400px]"
                      >
                        <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
                          <h3 className="font-black text-gray-900 text-sm">Notifications</h3>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                setIsNotificationsOpen(false);
                                setShowPreferencesModal(true);
                              }}
                              className="text-[10px] font-bold text-gray-500 hover:text-primary uppercase tracking-wider"
                            >
                              Settings
                            </button>
                            {notifications.filter(n => !n.read).length > 0 && (
                              <button onClick={markAllAsRead} className="text-[10px] font-bold text-primary hover:underline uppercase tracking-widest">
                                Mark all read
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="overflow-y-auto flex-1 p-2">
                          {notifications.length === 0 ? (
                            <div className="p-6 text-center text-gray-400 font-medium text-sm">No new notifications.</div>
                          ) : (
                            notifications.map((notif) => (
                              <div
                                key={notif.id}
                                onClick={() => {
                                  markNotificationAsRead(notif.id);
                                  setIsNotificationsOpen(false);
                                  if (notif.destinationSlug) {
                                    navigate(notif.destinationSlug);
                                  } else if (notif.orderId) {
                                    navigate(`/track-order/${notif.orderId}`);
                                  } else if (notif.productId) {
                                    navigate(`/products/${notif.productId}`);
                                  }
                                }}
                                className={`p-3 rounded-xl mb-1 cursor-pointer transition-all border border-transparent ${notif.read ? 'bg-white hover:bg-gray-50' : 'bg-primary/5 hover:border-primary/20 hover:bg-primary/10'}`}
                              >
                                <div className="flex justify-between items-start gap-2 mb-1">
                                  <span className={`text-xs font-bold ${notif.read ? 'text-gray-700' : 'text-gray-900'}`}>{notif.title}</span>
                                  {!notif.read && <span className="w-2 h-2 bg-primary rounded-full shrink-0 mt-1" />}
                                </div>
                                <p className={`text-xs ${notif.read ? 'text-gray-500' : 'text-gray-600 font-medium'}`}>{notif.message}</p>
                                <p className="text-[10px] font-bold text-gray-400 mt-2 uppercase tracking-wider">
                                  {new Date(notif.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                </p>
                              </div>
                            ))
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
              {/* Language Selector Button for Desktop */}
              <button
                type="button"
                onClick={openLanguageModal}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 hover:border-green-600 bg-white hover:bg-green-50/50 text-gray-700 hover:text-green-800 transition-all text-xs font-black shadow-2xs cursor-pointer"
                title="Change Language"
                aria-label="Change Language"
              >
                <Globe className="w-4 h-4 text-green-600 shrink-0" />
                <span className="text-gray-900">{currentLangOption.nativeName}</span>
              </button>

              {user ? (
                <Link to="/profile" className="relative group">
                  <div className="w-10 h-10 rounded-full border-2 border-gray-100 p-0.5 overflow-hidden transition-all group-hover:border-primary">
                    {user.photoURL ? (
                      <img src={user.photoURL} alt={user.displayName} className="w-full h-full rounded-full object-cover" />
                    ) : (
                      <div className="w-full h-full rounded-full bg-blue-500 flex items-center justify-center text-white font-bold text-sm">
                        {user.displayName?.[0]?.toUpperCase() || user.email[0].toUpperCase()}
                      </div>
                    )}
                  </div>
                </Link>
              ) : (
                <Link
                  to="/login"
                  className="bg-primary text-white px-6 py-2 rounded-lg font-medium hover:bg-primary-hover transition-colors shadow-lg shadow-blue-500/20"
                >
                  Login
                </Link>
              )}
            </div>

            {/* Mobile Actions (Always Visible) */}
            <div className="flex md:hidden items-center gap-1 sm:gap-3">
              <button
                type="button"
                onClick={openLanguageModal}
                className="text-gray-600 p-2 touch-target flex items-center justify-center hover:text-green-700 cursor-pointer"
                title="Change Language"
                aria-label="Change Language"
              >
                <Globe className="w-5 h-5 text-green-600" />
              </button>
              {notifications.length > 0 && (
                <button
                  onClick={() => setIsNotificationsOpen(true)}
                  className="text-gray-600 relative p-2.5 touch-target flex items-center justify-center"
                  aria-label="Notifications"
                >
                  <Bell className="w-6 h-6" />
                  {notifications.filter(n => !n.read).length > 0 && (
                    <span className="absolute top-2 right-2.5 w-2.5 h-2.5 bg-red-500 rounded-full border-2 border-white animate-pulse" />
                  )}
                </button>
              )}
              <Link to="/cart" className="text-gray-600 relative p-2.5 touch-target flex items-center justify-center" aria-label="Cart">
                <ShoppingCart className="w-6 h-6" />
                {cartCount > 0 && (
                  <span className="absolute top-1 right-1 bg-primary text-white text-[10px] font-bold rounded-full w-4 h-4 flex items-center justify-center">
                    {cartCount}
                  </span>
                )}
              </Link>
              <button
                className="p-2.5 touch-target text-gray-600 transition-transform active:scale-95 flex items-center justify-center"
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                aria-label={isMenuOpen ? "Close Menu" : "Open Menu"}
                aria-expanded={isMenuOpen}
              >
                {isMenuOpen ? <X className="w-7 h-7 text-primary" /> : <Menu className="w-7 h-7" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Secondary Category Nav (Top Category Section) */}
      <div className="border-t border-gray-100 bg-white relative group/secnav">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative flex items-center">
          <button
            type="button"
            onClick={scrollNavCategoryLeft}
            className="absolute left-1 z-10 p-1 rounded-full bg-white/90 shadow-md border border-gray-200 text-gray-600 hover:text-primary transition-opacity opacity-0 group-hover/secnav:opacity-100 hidden md:flex items-center justify-center"
            title="Scroll Left"
            aria-label="Scroll Left"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <div
            ref={navCategoryScrollRef}
            className="flex items-center h-11 gap-8 whitespace-nowrap overflow-x-auto scroll-smooth hide-scrollbar text-[11px] font-black text-gray-500 uppercase tracking-widest min-w-0 w-full"
          >
            {navCategories.map(cat => {
              const catSlug = getCategorySlug(cat);
              const isActive = Boolean(
                currentActiveCategorySlug && (
                  (cat.id === 'for-you' && currentActiveCategorySlug === 'for-you') ||
                  (cat.id !== 'for-you' && currentActiveCategorySlug !== 'for-you' && (
                    cat.id === currentActiveCategorySlug ||
                    cat.slug === currentActiveCategorySlug ||
                    ('seoSlug' in cat && (cat as any).seoSlug === currentActiveCategorySlug) ||
                    catSlug === currentActiveCategorySlug ||
                    (cat.name && cat.name.toLowerCase() === currentActiveCategorySlug.toLowerCase()) ||
                    (cat.name && createSlug(cat.name) === currentActiveCategorySlug) ||
                    (currentActiveCategorySlug.toLowerCase().startsWith('furnitur') && (cat.id === '9' || cat.slug === 'furniture' || cat.name?.toLowerCase().includes('furnitur')))
                  ))
                )
              );
              return (
                <Link
                  key={cat.id}
                  to={cat.id === 'for-you' ? '/for-you' : `/category/${catSlug}`}
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('viba_main_category_clicked', {
                      detail: { categorySlug: catSlug, categoryId: cat.id }
                    }));
                  }}
                  className={`transition-colors h-full flex items-center gap-2 border-b-2 pt-0.5 group shrink-0 ${
                    isActive
                      ? 'text-emerald-600 border-emerald-600 font-black'
                      : 'border-transparent text-gray-500 hover:text-emerald-600'
                  }`}
                >
                  <div className="w-5 h-5 flex items-center justify-center shrink-0">
                    {renderCategoryFallbackIcon(
                      cat.name,
                      cat.icon,
                      'w-5 h-5',
                      false,
                      isActive ? 'text-emerald-600' : 'text-gray-500 group-hover:text-emerald-600'
                    )}
                  </div>
                  <span>{cat.name}</span>
                </Link>
              );
            })}

            {/* Desktop skeleton placeholders while categories are loading if empty */}
            {catsLoading && CATEGORIES.length === 0 && (
              <>
                {['Mobiles', 'Fashion', 'Electronics', 'Home & Living', 'Beauty', 'Sports'].map((name, idx) => (
                  <div
                    key={`nav-cat-skeleton-${idx}`}
                    className="h-full flex items-center gap-2 animate-pulse text-gray-300 shrink-0 pointer-events-none select-none"
                  >
                    <div className="w-5 h-5 rounded-full bg-gray-200 shrink-0" />
                    <div className="w-16 h-3 bg-gray-200 rounded-full" />
                  </div>
                ))}
              </>
            )}
          </div>

          <button
            type="button"
            onClick={scrollNavCategoryRight}
            className="absolute right-1 z-10 p-1 rounded-full bg-white/90 shadow-md border border-gray-200 text-gray-600 hover:text-primary transition-opacity opacity-0 group-hover/secnav:opacity-100 hidden md:flex items-center justify-center"
            title="Scroll Right"
            aria-label="Scroll Right"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {isMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] md:hidden"
              onClick={() => setIsMenuOpen(false)}
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="fixed top-0 right-0 h-full w-[85%] max-w-sm bg-white z-[70] p-6 md:hidden shadow-2xl flex flex-col overflow-y-auto"
            >
              <div className="flex justify-between items-center mb-8">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em]">Navigation</span>
                <button onClick={() => setIsMenuOpen(false)} className="p-2 -mr-2 text-gray-400 hover:text-primary transition-colors">
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="flex flex-col gap-8">
                {/* Search in Drawer */}
                <form onSubmit={handleSearch} className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <Search className="h-4 w-4 text-gray-400" />
                  </div>
                  <input
                    type="text"
                    placeholder="What are you looking for?"
                    className="w-full bg-gray-50 border border-gray-100 rounded-2xl py-3.5 pl-11 pr-24 text-sm font-medium focus:outline-none focus:ring-4 focus:ring-primary/5 focus:bg-white transition-all shadow-sm"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  <div className="absolute right-2 flex items-center gap-1">
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={clearSearch}
                        className="p-2 text-gray-400 hover:text-rose-500"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={startVoiceSearch}
                      className={`p-2 transition-colors ${isListening ? 'text-red-500 animate-pulse' : 'text-gray-400 hover:text-primary'}`}
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                  </div>
                </form>

                {user && (
                  <Link to="/profile" onClick={() => setIsMenuOpen(false)} className="flex items-center gap-4 p-4 bg-gray-50 rounded-2xl border border-gray-100 hover:bg-gray-100 transition-colors">
                    <div className="w-14 h-14 rounded-full bg-primary flex items-center justify-center text-white font-black text-xl shadow-lg shadow-primary/20 overflow-hidden">
                      {user.photoURL ? (
                        <img src={user.photoURL} alt={user.displayName} className="w-full h-full object-cover" />
                      ) : (
                        user.displayName?.[0]?.toUpperCase() || user.email[0].toUpperCase()
                      )}
                    </div>
                    <div className="flex flex-col overflow-hidden">
                      <p className="font-black text-gray-900 truncate">{user.displayName || 'User'}</p>
                      <p className="text-[10px] font-bold text-primary uppercase tracking-widest">View Profile</p>
                    </div>
                  </Link>
                )}

                <div className="flex flex-col gap-4">
                  {[
                    { to: '/', label: 'Home', icon: HomeIcon },
                    { to: '/products', label: 'Store', icon: ShoppingCart },
                    { to: '/wishlist', label: 'Wishlist', icon: Heart, count: user?.wishlist?.filter(id => id && id.trim() !== '').length },
                    { to: '/track-order', label: 'Track Order', icon: History },
                    { to: '/faq', label: 'Help & Support', icon: Sparkles },
                  ].map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="flex items-center group/nav justify-between p-4 rounded-2xl hover:bg-primary/5 transition-all"
                      onClick={() => setIsMenuOpen(false)}
                    >
                      <div className="flex items-center gap-4">
                        <div className="w-10 h-10 rounded-xl bg-gray-50 flex items-center justify-center text-gray-400 group-hover/nav:bg-primary group-hover/nav:text-white transition-all">
                          <item.icon className="w-5 h-5" />
                        </div>
                        <span className="text-sm font-black text-gray-700 group-hover/nav:text-gray-900">{item.label}</span>
                      </div>
                      {item.count ? (
                        <span className="bg-primary/10 text-primary text-[10px] font-black px-2 py-1 rounded-lg">{item.count}</span>
                      ) : (
                        <ArrowRight className="w-4 h-4 text-gray-300 group-hover/nav:text-primary transition-all -translate-x-2 group-hover/nav:translate-x-0 opacity-0 group-hover/nav:opacity-100" />
                      )}
                    </Link>
                  ))}
                </div>

                <div className="pt-6 border-t border-gray-100">
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em] mb-4 ml-4">Categories</p>
                  <div className="grid grid-cols-2 gap-3">
                    {CATEGORIES.map(cat => (
                      <Link
                        key={cat.id}
                        to={`/categories/${getCategorySlug(cat)}`}
                        className="flex flex-col gap-3 p-4 bg-gray-50 rounded-2xl transition-all group/cat border border-gray-100 hover:bg-white hover:border-emerald-300"
                        onClick={() => setIsMenuOpen(false)}
                      >
                        <div className="w-8 h-8 rounded-lg bg-white flex items-center justify-center text-gray-400 shadow-sm transition-colors">
                          {cat.iconImage ? (
                            cat.iconImage.startsWith('http') || cat.iconImage.startsWith('data:') ? (
                              <img src={cat.iconImage} alt="" className="w-5 h-5 object-contain" />
                            ) : (
                              <span className="text-lg">{cat.iconImage}</span>
                            )
                          ) : cat.icon && !['smartphone', 'shirt', 'laptop', 'home', 'sparkles', 'tv'].includes(cat.icon) ? (
                            <span className="text-lg">{cat.icon}</span>
                          ) : (
                            getCategoryIcon(cat)
                          )}
                        </div>
                        <span className="text-[10px] font-black text-gray-700 uppercase tracking-widest" style={{ color: cat.color }}>{cat.name}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-auto pt-8 flex flex-col gap-3">
                {!user ? (
                  <Link
                    to="/login"
                    className="w-full bg-primary text-white text-center py-4 rounded-2xl font-black uppercase tracking-widest text-[11px] shadow-xl shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all"
                    onClick={() => setIsMenuOpen(false)}
                  >
                    Sign In to Account
                  </Link>
                ) : (
                  <button
                    onClick={() => { auth.signOut(); setIsMenuOpen(false); toast.success('You have logged out successfully.'); }}
                    className="w-full flex items-center justify-center gap-2 text-rose-500 font-black uppercase tracking-widest text-[11px] py-4 border-2 border-rose-50 rounded-2xl hover:bg-rose-50 transition-all"
                  >
                    <LogOut className="w-5 h-5" />
                    Sign Out
                  </button>
                )}
                <p className="text-center text-[10px] font-bold text-gray-300 uppercase tracking-widest mt-4">ViBa Mart v2.4.0</p>
              </div>
            </motion.div>

            {/* Mobile Notifications Drawer over existing drawer */}
            {isNotificationsOpen && (
              <motion.div
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                className="fixed top-0 right-0 h-full w-[85%] max-w-sm bg-white z-[80] p-6 shadow-2xl flex flex-col"
              >
                <div className="flex justify-between items-center mb-6">
                  <div>
                    <span className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em] block mb-1">Alerts</span>
                    <h2 className="text-xl font-black text-gray-900">Notifications</h2>
                  </div>
                  <button onClick={() => setIsNotificationsOpen(false)} className="p-2 -mr-2 text-gray-400 hover:text-primary transition-colors">
                    <X className="w-6 h-6" />
                  </button>
                </div>

                {notifications.filter(n => !n.read).length > 0 && (
                  <button onClick={markAllAsRead} className="text-xs font-bold text-primary hover:underline uppercase tracking-widest mb-4 self-start">
                    Mark all as read
                  </button>
                )}

                <div className="overflow-y-auto flex-1 -mx-2 px-2">
                  {notifications.length === 0 ? (
                    <div className="py-12 text-center text-gray-400 font-medium">No new notifications.</div>
                  ) : (
                    notifications.map((notif) => (
                      <div
                        key={notif.id}
                        onClick={() => {
                          markNotificationAsRead(notif.id);
                          if (notif.orderId) navigate(`/track-request/${notif.orderId}`);
                          setIsNotificationsOpen(false);
                          setIsMenuOpen(false);
                        }}
                        className={`p-4 rounded-2xl mb-2 cursor-pointer transition-all border ${notif.read ? 'bg-white border-gray-100 hover:border-gray-200' : 'bg-primary/5 border-primary/20'}`}
                      >
                        <div className="flex justify-between items-start gap-2 mb-2">
                          <span className={`text-sm font-black ${notif.read ? 'text-gray-700' : 'text-gray-900'}`}>{notif.title}</span>
                          {!notif.read && <span className="w-2.5 h-2.5 bg-primary rounded-full shrink-0 mt-1" />}
                        </div>
                        <p className={`text-xs ${notif.read ? 'text-gray-500' : 'text-gray-600 font-medium'}`}>{notif.message}</p>
                        <p className="text-[10px] font-bold text-gray-400 mt-3 uppercase tracking-wider">
                          {new Date(notif.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </motion.div>
            )}
          </>
        )}
      </AnimatePresence>

      {settings.enableVisualSearch && (
        <CameraSearchModal
          isOpen={isCameraSearchOpen}
          onClose={() => setIsCameraSearchOpen(false)}
          onSearch={(query) => {
            setSearchQuery(query);
            logSearch(query, 'visual');
            const updated = addRecentSearch(query, 10);
            setRecentSearches(updated);
            navigate(`/products?q=${encodeURIComponent(query)}`);
            setIsSearchFocused(false);
          }}
        />
      )}

      <LocationPickerModal
        isOpen={isLocationModalOpen}
        onClose={() => setIsLocationModalOpen(false)}
      />

      <CustomerNotificationPreferencesModal
        isOpen={showPreferencesModal}
        onClose={() => setShowPreferencesModal(false)}
      />
    </nav>
  );
}
