import React, { useState, useEffect, useContext } from 'react';
import { collection, onSnapshot, query, orderBy, limit, getDocs, deleteDoc, doc, getDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Package, Boxes, Factory, Truck, Sparkles, AlertTriangle, XCircle } from 'lucide-react';
import { analyzeInventoryForAlerts } from '../services/aiService';
import ChatAssistant from '../components/ChatAssistant';
import { AuthContext } from '../contexts/AuthContext';

export default function Dashboard() {
  const { currentUser } = useContext(AuthContext);
  const [userRole, setUserRole] = useState<string>('');
  
  useEffect(() => {
    const fetchUserRole = async () => {
      if (currentUser) {
        const userDoc = await getDoc(doc(db, 'users', currentUser.uid));
        setUserRole(userDoc.data()?.role || 'staff');
      }
    };
    fetchUserRole();
  }, [currentUser]);

  const [stats, setStats] = useState({
    rawMaterials: 0,
    finishedProducts: 0,
    recentProduction: 0,
    recentOutbound: 0
  });
  
  const [recentLogs, setRecentLogs] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<string[]>([]);
  const [forecasting, setForecasting] = useState<string>('');
  const [loadingAi, setLoadingAi] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetInput, setResetInput] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);

  const handleVoidAction = async (logId: string, collectionName: string, performedBy: string) => {
    if (!currentUser) return;
    
    // Permission check
    if (userRole !== 'admin' && userRole !== 'COO' && performedBy !== currentUser.uid) {
      alert("Permission Denied");
      return;
    }

    try {
      const response = await fetch('/api/void-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          logId,
          collectionName,
          userId: currentUser.uid,
          userRole,
          notes: 'Voided by user'
        })
      });
      
      if (!response.ok) throw new Error("Failed to void action");
      alert("Action voided successfully");
    } catch (error) {
      alert("Error voiding action: " + (error as Error).message);
    }
  };

  useEffect(() => {
    // Listeners for stats
    const unsubRaw = onSnapshot(collection(db, 'raw_materials'), (snap) => {
      setStats(s => ({ ...s, rawMaterials: snap.size }));
    }, (error) => {
      console.error('Error in raw_materials snapshot listener:', error);
    });
    
    const unsubFinished = onSnapshot(collection(db, 'finished_products'), (snap) => {
      setStats(s => ({ ...s, finishedProducts: snap.size }));
    }, (error) => {
      console.error('Error in finished_products snapshot listener:', error);
    });

    // Listeners for recent activity
    const qProd = query(collection(db, 'production_logs'), orderBy('timestamp', 'desc'), limit(5));
    const unsubProd = onSnapshot(qProd, (snap) => {
      setStats(s => ({ ...s, recentProduction: snap.size }));
      const logs = snap.docs.map(doc => ({ id: doc.id, type: 'production', ...(doc.data() as any) }));
      updateRecentLogs(logs, 'production');
    }, (error) => {
      console.error('Error in production_logs snapshot listener:', error);
    });

    const qOutFinished = query(collection(db, 'outbound_logs_finished'), orderBy('timestamp', 'desc'), limit(5));
    const unsubOutFinished = onSnapshot(qOutFinished, (snap) => {
      setStats(s => ({ ...s, recentOutbound: snap.size }));
      const logs = snap.docs.map(doc => ({ id: doc.id, type: 'outbound_finished', ...(doc.data() as any) }));
      updateCombinedOutbound(logs, 'finished');
    }, (error) => {
      console.error('Error in outbound_logs_finished snapshot listener:', error);
    });

    const qOutRaw = query(collection(db, 'outbound_logs_raw'), orderBy('timestamp', 'desc'), limit(5));
    const unsubOutRaw = onSnapshot(qOutRaw, (snap) => {
      const logs = snap.docs.map(doc => ({ id: doc.id, type: 'outbound_raw', ...(doc.data() as any) }));
      updateCombinedOutbound(logs, 'raw');
    }, (error) => {
      console.error('Error in outbound_logs_raw snapshot listener:', error);
    });

    let allProd: any[] = [];
    let allOut: any[] = [];
    let outFinished: any[] = [];
    let outRaw: any[] = [];

    const updateCombinedOutbound = (logs: any[], type: 'finished' | 'raw') => {
      if (type === 'finished') outFinished = logs;
      if (type === 'raw') outRaw = logs;
      allOut = [...outFinished, ...outRaw];
      combineAllLogs();
    };

    const updateRecentLogs = (logs: any[], type: 'production') => {
      allProd = logs;
      combineAllLogs();
    };

    const combineAllLogs = () => {
      const combined = [...allProd, ...allOut].sort((a, b) => {
        const timeA = a.timestamp?.toMillis() || 0;
        const timeB = b.timestamp?.toMillis() || 0;
        return timeB - timeA;
      }).slice(0, 8);
      setRecentLogs(combined);
    };

    return () => {
      unsubRaw();
      unsubFinished();
      unsubProd();
      unsubOutFinished();
      unsubOutRaw();
    };
  }, []);

  // AI Integration
  const generateAiInsights = async () => {
    setLoadingAi(true);
    try {
      // Fetch data for analysis
      const rawSnap = await getDocs(collection(db, "raw_materials"));
      const finishedSnap = await getDocs(collection(db, "finished_products"));
      const summary = {
        rawMaterials: rawSnap.docs.map(d => d.data()),
        finishedProducts: finishedSnap.docs.map(d => d.data()),
      };

      const analysis = await analyzeInventoryForAlerts(summary);
      setAlerts(analysis.alerts || []);
      setForecasting(analysis.forecasting || '');
    } catch (error) {
      console.error("AI Generation error:", error);
    } finally {
      setLoadingAi(false);
    }
  };

  const handleFactoryReset = async () => {
    if (resetInput !== 'RESET') {
      setResetError('Please type "RESET" to confirm.');
      return;
    }

    try {
      setResetError('');
      const collectionsToClear = [
        'raw_materials',
        'finished_products',
        'production_logs',
        'outbound_logs_finished',
        'outbound_logs_raw',
        'audit_logs'
      ];

      for (const colName of collectionsToClear) {
        const snap = await getDocs(collection(db, colName));
        for (const docSnap of snap.docs) {
          await deleteDoc(doc(db, colName, docSnap.id));
        }
      }
      
      setResetSuccess(true);
      setTimeout(() => {
        setShowResetModal(false);
        setResetSuccess(false);
        setResetInput('');
      }, 2000);
    } catch (error) {
      console.error('Error resetting system:', error);
      setResetError('Failed to reset system: ' + (error as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
        {userRole === 'admin' && (
          <button
            onClick={() => setShowResetModal(true)}
            className="flex items-center px-4 py-2 bg-red-600 text-white text-sm font-medium rounded-md hover:bg-red-700 shadow-sm"
          >
            <AlertTriangle className="w-4 h-4 mr-2" />
            Factory Reset
          </button>
        )}
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="bg-white rounded-2xl p-4 sm:p-6 border border-gray-100 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center">
            <div className="p-2 sm:p-3 rounded-xl bg-red-50 text-red-600">
              <Package className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div className="ml-3 sm:ml-4">
              <p className="text-xs sm:text-sm font-medium text-gray-500">Raw Materials</p>
              <p className="text-xl sm:text-2xl font-bold text-gray-900">{stats.rawMaterials}</p>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-6 border border-gray-100 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center">
            <div className="p-2 sm:p-3 rounded-xl bg-orange-50 text-orange-600">
              <Boxes className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div className="ml-3 sm:ml-4">
              <p className="text-xs sm:text-sm font-medium text-gray-500">Finished Products</p>
              <p className="text-xl sm:text-2xl font-bold text-gray-900">{stats.finishedProducts}</p>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-6 border border-gray-100 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center">
            <div className="p-2 sm:p-3 rounded-xl bg-yellow-50 text-yellow-600">
              <Factory className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div className="ml-3 sm:ml-4">
              <p className="text-xs sm:text-sm font-medium text-gray-500">Production Runs</p>
              <p className="text-xl sm:text-2xl font-bold text-gray-900">{stats.recentProduction}</p>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-6 border border-gray-100 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center">
            <div className="p-2 sm:p-3 rounded-xl bg-red-50 text-red-600">
              <Truck className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div className="ml-3 sm:ml-4">
              <p className="text-xs sm:text-sm font-medium text-gray-500">Shipments</p>
              <p className="text-xl sm:text-2xl font-bold text-gray-900">{stats.recentOutbound}</p>
            </div>
          </div>
        </div>
      </div>

      {/* AI Insights & Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div className="flex items-center">
              <div className="p-2 rounded-lg bg-gradient-to-br from-red-600 to-yellow-500 text-white mr-4">
                <Sparkles className="h-5 w-5 sm:h-6 sm:w-6" />
              </div>
              <h2 className="text-lg sm:text-xl font-display font-bold text-gray-900">AI Inventory Insights</h2>
            </div>
            <button 
              onClick={generateAiInsights}
              disabled={loadingAi}
              className="w-full sm:w-auto px-5 py-2.5 bg-gray-900 text-white text-sm font-semibold rounded-xl hover:bg-gray-800 disabled:opacity-50 transition-colors"
            >
              {loadingAi ? 'Analyzing...' : 'Generate Insights'}
            </button>
          </div>
          <div className="bg-gray-50 rounded-xl p-4 sm:p-6 text-sm sm:text-base text-gray-700 leading-relaxed">
            {forecasting ? (
              <p>{forecasting}</p>
            ) : (
              <p className="text-gray-500 italic">Click "Generate Insights" to get AI-powered forecasting and suggestions based on your recent activity.</p>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 sm:p-8">
          <h2 className="text-lg sm:text-xl font-display font-bold text-gray-900 mb-6 flex items-center">
            <AlertTriangle className="h-5 w-5 sm:h-6 sm:w-6 text-red-500 mr-2" />
            Anomaly Alerts
          </h2>
          {alerts.length > 0 ? (
            <ul className="space-y-3">
              {alerts.map((alert, i) => (
                <li key={i} className="bg-red-50 text-red-800 p-3 rounded-lg text-xs sm:text-sm font-medium">
                  {alert}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-gray-500 italic text-sm">No anomalies detected.</p>
          )}
        </div>
      </div>

      {/* Recent Activity */}
      <div className="bg-white shadow-sm border border-gray-100 rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-8 py-4 sm:py-6 border-b border-gray-100">
          <h3 className="text-lg sm:text-xl font-display font-bold text-gray-900">Recent Activity</h3>
        </div>
        <div className="overflow-x-auto">
          <ul className="divide-y divide-gray-100">
            {recentLogs.length === 0 ? (
              <li className="px-4 sm:px-8 py-6 text-gray-500 text-center text-sm">No recent activity</li>
            ) : (
              recentLogs.filter(log => userRole === 'admin' || userRole === 'COO' || log.performedBy === currentUser?.uid).map((log) => (
                <li key={log.id} className={`px-4 sm:px-8 py-4 sm:py-5 hover:bg-gray-50 transition-colors ${log.status === 'voided' ? 'bg-red-50' : 'bg-white'}`}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start sm:items-center">
                      {log.type === 'production' ? (
                        <div className={`p-2 rounded-lg mr-3 sm:mr-4 ${log.status === 'voided' ? 'bg-red-100 text-red-600' : 'bg-green-50 text-green-600'}`}>
                          <Factory className="h-4 w-4 sm:h-5 sm:w-5" />
                        </div>
                      ) : (
                        <div className={`p-2 rounded-lg mr-3 sm:mr-4 ${log.status === 'voided' ? 'bg-red-100 text-red-600' : 'bg-blue-50 text-blue-600'}`}>
                          <Truck className="h-4 w-4 sm:h-5 sm:w-5" />
                        </div>
                      )}
                      <div>
                        <p className={`text-xs sm:text-sm font-semibold ${log.status === 'voided' ? 'text-red-900 line-through' : 'text-gray-900'}`}>
                          {log.type === 'production' 
                            ? `Produced ${log.quantity_produced}x ${log.product_name || 'Product'}`
                            : `Shipped ${log.quantity}x ${log.item_name || 'Item'} to ${log.destination}`
                          }
                        </p>
                        <p className="text-[10px] sm:text-xs text-gray-500 mt-0.5">
                          {log.timestamp ? new Date(log.timestamp.toDate()).toLocaleString() : 'Just now'} 
                          <span className="hidden sm:inline">
                            {log.performedBy && ` • By: ${log.performedBy}`}
                            {log.status === 'voided' && log.voidedBy && ` • Voided By: ${log.voidedBy}`}
                          </span>
                        </p>
                      </div>
                    </div>
                    {log.status !== 'voided' && (userRole === 'admin' || userRole === 'COO' || log.performedBy === currentUser?.uid) && (
                      <button
                        onClick={() => handleVoidAction(log.id, log.collectionName, log.performedBy)}
                        className="self-end sm:self-auto flex items-center px-3 py-1.5 bg-red-50 text-[10px] sm:text-xs font-bold text-red-600 rounded-lg hover:bg-red-100"
                      >
                        <XCircle className="h-3 w-3 sm:h-4 sm:w-4 mr-1" />
                        Void
                      </button>
                    )}
                  </div>
                </li>
              ))
            )}
          </ul>
        </div>
      </div>

      <ChatAssistant />

      {/* Reset Modal */}
      {showResetModal && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-6">
            <div className="flex items-center justify-center w-12 h-12 mx-auto bg-red-100 rounded-full mb-4">
              <AlertTriangle className="h-6 w-6 text-red-600" />
            </div>
            <h2 className="text-lg font-medium text-center mb-2">Factory Reset</h2>
            <p className="text-sm text-gray-500 text-center mb-4">
              WARNING: This will delete ALL data in the system (Raw Materials, Finished Products, Logs, etc.). This action CANNOT be undone.
            </p>
            
            {resetSuccess ? (
              <div className="mb-4 bg-green-50 p-3 rounded-md text-center">
                <p className="text-sm text-green-700 font-medium">System successfully reset!</p>
              </div>
            ) : (
              <>
                {resetError && (
                  <div className="mb-4 bg-red-50 p-3 rounded-md text-sm text-red-700">
                    {resetError}
                  </div>
                )}
                <div className="mb-4">
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Type "RESET" to confirm:
                  </label>
                  <input
                    type="text"
                    value={resetInput}
                    onChange={(e) => setResetInput(e.target.value)}
                    className="block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-red-500 focus:border-red-500 sm:text-sm"
                    placeholder="RESET"
                  />
                </div>
                <div className="mt-5 sm:mt-6 flex space-x-3">
                  <button
                    type="button"
                    onClick={() => { setShowResetModal(false); setResetInput(''); setResetError(''); }}
                    className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleFactoryReset}
                    disabled={resetInput !== 'RESET'}
                    className="flex-1 bg-red-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    Confirm Reset
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
