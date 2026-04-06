import React, { useState, useEffect } from 'react';
import { Outlet, Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import Logo from './Logo';
import { 
  LayoutDashboard, 
  Package, 
  Boxes, 
  Factory, 
  Truck, 
  LogOut,
  Menu,
  X,
  History,
  Users,
  UserCircle
} from 'lucide-react';

export default function Layout() {
  const { currentUser, logout } = useAuth();
  const [userData, setUserData] = useState<any>(null);

  useEffect(() => {
    if (!currentUser) return;

    const unsub = onSnapshot(doc(db, 'users', currentUser.uid), (doc) => {
      if (doc.exists()) {
        setUserData(doc.data());
      }
    }, (error) => {
      console.error('Error in user data snapshot listener:', error);
    });

    return () => unsub();
  }, [currentUser]);

  const userRole = userData?.role || 'staff';

  const navigate = useNavigate();
  const location = useLocation();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const handleLogout = async () => {
    try {
      await logout();
      navigate('/login');
    } catch (error) {
      console.error('Failed to log out', error);
    }
  };

  const navItems = [
    { name: 'Dashboard', path: '/', icon: LayoutDashboard },
    { name: 'Profile', path: '/profile', icon: UserCircle },
    { name: 'Raw Materials', path: '/raw-materials', icon: Package },
    { name: 'Production', path: '/production', icon: Factory },
    { name: 'Finished Products', path: '/finished-products', icon: Boxes },
    { name: 'Outbound', path: '/outbound', icon: Truck },
    ...(userRole === 'admin' || userRole === 'COO' ? [{ name: 'Audit Logs', path: '/audit-logs', icon: History }] : []),
    ...(userRole === 'admin' ? [{ name: 'User Management', path: '/users', icon: Users }] : []),
  ];

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col md:flex-row font-sans">
      {/* Mobile Top Bar */}
      <div className="md:hidden bg-white border-b border-gray-200 px-4 py-3 flex justify-between items-center z-10">
        <Logo />
        <button 
          onClick={() => setIsSidebarOpen(!isSidebarOpen)} 
          className="text-gray-500 hover:text-gray-700 focus:outline-none"
        >
          {isSidebarOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>

      {/* Sidebar Overlay */}
      {isSidebarOpen && (
        <div 
          className="fixed inset-0 bg-gray-600 bg-opacity-75 z-20 md:hidden" 
          onClick={() => setIsSidebarOpen(false)} 
        />
      )}

      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-30 w-64 bg-white border-r border-gray-200 flex flex-col transform transition-transform duration-300 ease-in-out md:relative md:translate-x-0 ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="h-20 flex items-center px-6 border-b border-gray-100 hidden md:flex">
          <Logo />
        </div>
        
        <nav className="flex-1 py-6 px-4 space-y-2 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.name}
                to={item.path}
                onClick={() => setIsSidebarOpen(false)}
                className={`flex items-center px-4 py-3 text-sm font-semibold rounded-xl transition-all duration-200 ${
                  isActive 
                    ? 'bg-gradient-to-r from-red-600 via-orange-500 to-yellow-500 text-white shadow-lg shadow-red-500/20' 
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                <Icon className={`mr-3 h-5 w-5 ${isActive ? 'text-white' : 'text-gray-400'}`} />
                {item.name}
              </Link>
            );
          })}
        </nav>

        <div className="p-6 border-t border-gray-100">
          <Link to="/profile" className="flex items-center mb-6 group cursor-pointer">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-red-600 to-yellow-500 flex items-center justify-center text-white font-bold text-lg shadow-md overflow-hidden group-hover:ring-2 group-hover:ring-red-500 transition-all">
              {userData?.photoURL ? (
                <img src={userData.photoURL} alt="Profile" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                currentUser?.email?.charAt(0).toUpperCase() || 'U'
              )}
            </div>
            <div className="ml-3 truncate">
              <p className="text-sm font-semibold text-gray-900 truncate group-hover:text-red-600 transition-colors">
                {userData?.displayName || currentUser?.displayName || currentUser?.email?.split('@')[0]}
              </p>
              <p className="text-xs text-gray-500 truncate">{currentUser?.email}</p>
            </div>
          </Link>
          <button
            onClick={handleLogout}
            className="flex items-center w-full px-4 py-2.5 text-sm font-semibold text-red-600 rounded-xl hover:bg-red-50 transition-colors"
          >
            <LogOut className="mr-3 h-5 w-5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col h-[calc(100vh-57px)] md:h-screen overflow-hidden bg-gray-50/50">
        <div className="flex-1 overflow-y-auto p-6 md:p-10">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
