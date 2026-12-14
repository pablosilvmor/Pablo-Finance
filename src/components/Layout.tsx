import React, { useState, createContext, useContext, useEffect } from 'react';
import { Outlet, useLocation, Link } from 'react-router';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { LayoutDashboard, ArrowRightLeft, Target, MoreHorizontal, Plus, Calendar, PiggyBank, Calculator } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TransactionMenuOverlay } from './TransactionMenuOverlay';
import { NewTransactionDialog } from './NewTransactionDialog';
import { TipsOverlay } from './TipsOverlay';
import { MobileMoreMenu } from './MobileMoreMenu';
import { OfflineIndicator } from './OfflineIndicator';
import { useNavigate } from 'react-router';
import { motion, AnimatePresence } from 'framer-motion';
import { GlobalSearchDialog } from './GlobalSearchDialog';
import { PrivacyPasswordDialog } from './PrivacyPasswordDialog';
import { ProfileDialog } from './ProfileDialog';
import { ShareDialog } from './ShareDialog';
import { SubscriptionDialog } from './SubscriptionDialog';
import { useAppStore } from '@/lib/store';

interface FocusModeContextType {
  isFocusMode: boolean;
  setIsFocusMode: (value: boolean) => void;
  toggleFocusMode: () => void;
}

const FocusModeContext = createContext<FocusModeContextType>({
  isFocusMode: false,
  setIsFocusMode: () => {},
  toggleFocusMode: () => {},
});

export const useFocusMode = () => useContext(FocusModeContext);

export const Layout = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { updateUserSettings } = useAppStore();
  const [isSidebarPinned, setIsSidebarPinned] = useState<boolean>(() => {
    try {
      return localStorage.getItem('dindin-sidebar-mode') === 'pinned';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('dindin-sidebar-mode', isSidebarPinned ? 'pinned' : 'auto');
    } catch {
      // ignore storage errors
    }
  }, [isSidebarPinned]);

  const [isFocusMode, setIsFocusMode] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isNewTransactionOpen, setIsNewTransactionOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [newTransactionType, setNewTransactionType] = useState<'expense' | 'income'>('expense');

  // Global Dialog States
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isSubscriptionOpen, setIsSubscriptionOpen] = useState(false);

  React.useEffect(() => {
    const handleOpenSearch = () => setIsSearchOpen(true);
    const handleOpenPrivacy = () => setIsPrivacyOpen(true);
    const handleOpenProfile = () => setIsProfileOpen(true);
    const handleOpenShare = () => setIsShareOpen(true);
    const handleOpenSubscription = () => setIsSubscriptionOpen(true);

    window.addEventListener('open-global-search', handleOpenSearch);
    window.addEventListener('open-privacy-password', handleOpenPrivacy);
    window.addEventListener('open-profile', handleOpenProfile);
    window.addEventListener('open-share', handleOpenShare);
    window.addEventListener('open-subscription', handleOpenSubscription);

    return () => {
      window.removeEventListener('open-global-search', handleOpenSearch);
      window.removeEventListener('open-privacy-password', handleOpenPrivacy);
      window.removeEventListener('open-profile', handleOpenProfile);
      window.removeEventListener('open-share', handleOpenShare);
      window.removeEventListener('open-subscription', handleOpenSubscription);
    };
  }, []);

  const handleMenuSelect = (type: 'expense' | 'income' | 'piggy-bank') => {
    setIsMenuOpen(false);
    if (type === 'piggy-bank') {
      navigate('/piggy-bank');
    } else {
      setNewTransactionType(type);
      setIsNewTransactionOpen(true);
    }
  };

  const bottomNavItems = [
    { icon: LayoutDashboard, label: 'Principal', path: '/' },
    { icon: ArrowRightLeft, label: 'Transações', path: '/transactions' },
    { icon: Calculator, label: 'Calculadoras', path: '/calculators' },
    { icon: MoreHorizontal, label: 'Mais', path: '/more' },
  ];

  useEffect(() => {
    const focusablePaths = ['/transactions', '/expenses', '/incomes'];
    if (isFocusMode && !focusablePaths.includes(location.pathname)) {
      setIsFocusMode(false);
    }
  }, [location.pathname, isFocusMode]);

  useEffect(() => {
    if (!isFocusMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"], [data-slot="dialog-content"]')) {
        setIsFocusMode(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFocusMode]);

  const toggleFocusMode = () => setIsFocusMode((prev) => !prev);

  return (
    <FocusModeContext.Provider value={{ isFocusMode, setIsFocusMode, toggleFocusMode }}>
    <div className="min-h-screen bg-background flex overflow-hidden">
      {!isFocusMode && (
        <div className="hidden md:block">
          <Sidebar isPinned={isSidebarPinned} setIsPinned={setIsSidebarPinned} />
        </div>
      )}
      <div className={cn(
        "flex-1 flex flex-col w-full h-screen transition-all duration-300 ease-in-out relative overflow-hidden",
        isFocusMode ? "md:ml-0" : (isSidebarPinned ? "md:ml-64" : "md:ml-20")
      )}>
        {!isFocusMode && (
          <div className="md:hidden">
            <Header />
          </div>
        )}
        <main className={cn(
          "flex-1 relative overflow-y-auto overflow-x-hidden transition-all duration-300",
          isFocusMode ? "p-2 md:p-3 pb-4 md:pb-3" : "p-4 md:p-6 pb-24 md:pb-6"
        )}>
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, scale: 0.99 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className="h-full w-full"
          >
            <Outlet />
          </motion.div>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      {!isFocusMode && (
      <div className="md:hidden fixed bottom-0 left-0 right-0 bg-white dark:bg-[#1A1A1A] border-t border-zinc-200 dark:border-zinc-800 flex justify-around items-center h-16 px-1 z-50">
        {bottomNavItems.slice(0, 2).map((item) => {
          const isActive = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              className={cn(
                "flex flex-col items-center justify-center w-14 h-full gap-1",
                isActive ? "text-purple-600" : "text-zinc-500 dark:text-zinc-400"
              )}
            >
              <item.icon className="w-5 h-5" />
              <span className="text-[10px] font-medium truncate w-full text-center">{item.label}</span>
            </Link>
          );
        })}

        <div className="relative -top-6">
          <button 
            onClick={() => setIsMenuOpen(true)}
            className={cn(
              "w-14 h-14 rounded-full flex items-center justify-center text-white shadow-lg transition-colors",
              location.pathname === '/expenses' 
                ? "bg-red-500 shadow-red-500/30 hover:bg-red-600" 
                : location.pathname === '/incomes'
                  ? "bg-green-500 shadow-green-500/30 hover:bg-green-600"
                  : "bg-purple-600 shadow-purple-600/30 hover:bg-purple-700"
            )}
          >
            <Plus className="w-6 h-6" />
          </button>
        </div>

        {bottomNavItems.slice(2).map((item) => {
          const isActive = location.pathname === item.path;
          
          if (item.label === 'Mais') {
            return (
              <button
                key="more"
                onClick={() => setIsMoreMenuOpen(true)}
                className={cn(
                  "flex flex-col items-center justify-center w-14 h-full gap-1",
                  isMoreMenuOpen ? "text-purple-600" : "text-zinc-500 dark:text-zinc-400"
                )}
              >
                <item.icon className="w-5 h-5" />
                <span className="text-[10px] font-medium truncate w-full text-center">{item.label}</span>
              </button>
            );
          }

          return (
            <Link
              key={item.path}
              to={item.path}
              className={cn(
                "flex flex-col items-center justify-center w-14 h-full gap-1",
                isActive ? "text-purple-600" : "text-zinc-500 dark:text-zinc-400"
              )}
            >
              <item.icon className="w-5 h-5" />
              <span className="text-[10px] font-medium truncate w-full text-center">{item.label}</span>
            </Link>
          );
        })}
        </div>
      )}

      <TransactionMenuOverlay 
        isOpen={isMenuOpen} 
        onClose={() => setIsMenuOpen(false)} 
        onSelect={handleMenuSelect} 
      />

      <MobileMoreMenu 
        isOpen={isMoreMenuOpen} 
        onClose={() => setIsMoreMenuOpen(false)} 
      />

      <NewTransactionDialog 
        open={isNewTransactionOpen} 
        onOpenChange={setIsNewTransactionOpen} 
        initialType={newTransactionType}
      />

      <GlobalSearchDialog 
        open={isSearchOpen} 
        onOpenChange={setIsSearchOpen} 
      />

      <PrivacyPasswordDialog 
        open={isPrivacyOpen} 
        onOpenChange={setIsPrivacyOpen}
        onSuccess={() => updateUserSettings({ showValues: true })}
      />

      <ProfileDialog 
        open={isProfileOpen} 
        onOpenChange={setIsProfileOpen} 
      />

      <ShareDialog 
        open={isShareOpen} 
        onOpenChange={setIsShareOpen} 
      />

      <SubscriptionDialog 
        open={isSubscriptionOpen} 
        onOpenChange={setIsSubscriptionOpen} 
      />

      <TipsOverlay />
      <OfflineIndicator />
    </div>
    </FocusModeContext.Provider>
  );
};
