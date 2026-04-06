import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, doc, serverTimestamp, increment, writeBatch, getDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { Truck, AlertCircle, Trash2, XCircle } from 'lucide-react';
import { logAudit } from '../utils/audit';

export default function Outbound() {
  const [products, setProducts] = useState<any[]>([]);
  const [rawMaterials, setRawMaterials] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  
  const [showShipModal, setShowShipModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showClearAllModal, setShowClearAllModal] = useState(false);
  const [logToDelete, setLogToDelete] = useState<any>(null);
  const [shipType, setShipType] = useState<'raw' | 'finished'>('finished');
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [selectedBatchSku, setSelectedBatchSku] = useState<string>('AUTO');
  const [error, setError] = useState('');
  const [userRole, setUserRole] = useState<string>('');
  
  const { currentUser } = useAuth();

  useEffect(() => {
    const fetchUserRole = async () => {
      if (currentUser) {
        const userDoc = await getDoc(doc(db, 'users', currentUser.uid));
        setUserRole(userDoc.data()?.role || 'staff');
      }
    };
    fetchUserRole();
  }, [currentUser]);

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
    const unsubProducts = onSnapshot(collection(db, 'finished_products'), (snapshot) => {
      setProducts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => {
      console.error('Error in finished_products snapshot listener:', error);
    });

    const unsubRaw = onSnapshot(collection(db, 'raw_materials'), (snapshot) => {
      setRawMaterials(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => {
      console.error('Error in raw_materials snapshot listener:', error);
    });

    // Combine logs for display
    const unsubLogsFinished = onSnapshot(collection(db, 'outbound_logs_finished'), (snapshot) => {
      const finishedLogs = snapshot.docs.map(doc => ({ id: doc.id, type: 'finished', ...(doc.data() as any) }));
      updateCombinedLogs(finishedLogs, 'finished');
    }, (error) => {
      console.error('Error in outbound_logs_finished snapshot listener:', error);
      setLoading(false);
    });

    const unsubLogsRaw = onSnapshot(collection(db, 'outbound_logs_raw'), (snapshot) => {
      const rawLogs = snapshot.docs.map(doc => ({ id: doc.id, type: 'raw', ...(doc.data() as any) }));
      updateCombinedLogs(rawLogs, 'raw');
    }, (error) => {
      console.error('Error in outbound_logs_raw snapshot listener:', error);
      setLoading(false);
    });

    let allFinished: any[] = [];
    let allRaw: any[] = [];

    const updateCombinedLogs = (newLogs: any[], type: 'finished' | 'raw') => {
      if (type === 'finished') allFinished = newLogs;
      if (type === 'raw') allRaw = newLogs;
      
      const combined = [...allFinished, ...allRaw].sort((a, b) => {
        const timeA = a.timestamp?.toMillis() || 0;
        const timeB = b.timestamp?.toMillis() || 0;
        return timeB - timeA;
      });
      setLogs(combined);
      setLoading(false);
    };

    return () => {
      unsubProducts();
      unsubRaw();
      unsubLogsFinished();
      unsubLogsRaw();
    };
  }, []);

  const handleShip = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    if (!selectedItem) return;
    
    const formData = new FormData(e.currentTarget);
    const qtyToShip = Number(formData.get('quantity'));
    const destination = formData.get('destination');
    
    try {
      const batch = writeBatch(db);
      
      const collectionName = shipType === 'finished' ? 'finished_products' : 'raw_materials';
      const logCollectionName = shipType === 'finished' ? 'outbound_logs_finished' : 'outbound_logs_raw';
      const idField = shipType === 'finished' ? 'finished_product_id' : 'raw_material_id';
      
      // 1. Check stock
      const itemRef = doc(db, collectionName, selectedItem.id);
      const itemSnap = await getDoc(itemRef);
      
      if (!itemSnap.exists()) {
        throw new Error(`Item not found`);
      }
      
      const itemData = itemSnap.data();
      const updatedBatches = [...(itemData.batches || [])];
      const totalAvailable = updatedBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);

      if (totalAvailable < qtyToShip) {
        throw new Error(`Insufficient stock in batches. Need ${qtyToShip}, have ${totalAvailable}`);
      }
      
      // 2. Deduct stock and Create outbound log
      const logRef = doc(collection(db, logCollectionName));
      let remainingToDeduct = qtyToShip;
      const batchesDeducted = [];

      if (selectedBatchSku === 'AUTO') {
        for (let i = 0; i < updatedBatches.length; i++) {
          if (remainingToDeduct <= 0) break;
          if (updatedBatches[i].quantity > 0) {
            const deduct = Math.min(updatedBatches[i].quantity, remainingToDeduct);
            updatedBatches[i].quantity -= deduct;
            remainingToDeduct -= deduct;
            batchesDeducted.push({ sku: updatedBatches[i].sku, qty: deduct });
          }
        }
      } else {
        const batchIndex = updatedBatches.findIndex(b => b.sku === selectedBatchSku);
        if (batchIndex === -1) {
          throw new Error(`Batch ${selectedBatchSku} not found.`);
        }
        if (updatedBatches[batchIndex].quantity < qtyToShip) {
          throw new Error(`Insufficient stock in batch ${selectedBatchSku}. Have ${updatedBatches[batchIndex].quantity}, need ${qtyToShip}.`);
        }
        updatedBatches[batchIndex].quantity -= qtyToShip;
        batchesDeducted.push({ sku: selectedBatchSku, qty: qtyToShip });
        remainingToDeduct = 0;
      }

      if (remainingToDeduct > 0) {
        throw new Error(`Insufficient stock in batches to complete shipment.`);
      }

      batch.update(itemRef, {
        quantity: totalAvailable - qtyToShip,
        batches: updatedBatches,
        updated_at: serverTimestamp()
      });

      batch.set(logRef, {
        [idField]: selectedItem.id,
        item_name: selectedItem.name,
        quantity: qtyToShip,
        batches_deducted: batchesDeducted,
        destination: destination,
        shipped_by: currentUser?.uid,
        timestamp: serverTimestamp()
      });
      
      await batch.commit();
      await logAudit('SHIP', 'SHIPMENT', logRef.id, selectedItem.name, `Shipped ${qtyToShip} units to ${destination}`, currentUser?.uid || 'unknown', batchesDeducted.map(b => b.sku).join(', '));

      setShowShipModal(false);
      setSelectedItem(null);
    } catch (err: any) {
      console.error("Error in shipping: ", err);
      setError(err.message || 'Failed to complete shipment');
    }
  };

  const getItemsList = () => shipType === 'finished' ? products : rawMaterials;

  const handleDeleteLog = async () => {
    if (!logToDelete) return;
    
    try {
      const batch = writeBatch(db);
      
      const collectionName = logToDelete.type === 'finished' ? 'finished_products' : 'raw_materials';
      const logCollectionName = logToDelete.type === 'finished' ? 'outbound_logs_finished' : 'outbound_logs_raw';
      const idField = logToDelete.type === 'finished' ? 'finished_product_id' : 'raw_material_id';

      const itemRef = doc(db, collectionName, logToDelete[idField]);
      const itemSnap = await getDoc(itemRef);
      if (itemSnap.exists()) {
        const itemData = itemSnap.data();
        const updatedBatches = [...(itemData.batches || [])];
        
        if (logToDelete.batches_deducted) {
          for (const b of logToDelete.batches_deducted) {
            const batchIndex = updatedBatches.findIndex(ub => ub.sku === b.sku);
            if (batchIndex !== -1) {
              updatedBatches[batchIndex].quantity += b.qty;
            } else {
              // Fallback: If batch missing, add it back to the beginning (FIFO)
              updatedBatches.unshift({
                sku: b.sku,
                quantity: b.qty,
                initial_quantity: b.qty,
                created_at: new Date().toISOString(),
                expiration_date: null
              });
            }
          }
        } else {
          if (updatedBatches.length > 0) {
            updatedBatches[0].quantity += logToDelete.quantity;
          } else {
            updatedBatches.push({
              sku: `RESTORED-${Date.now()}`,
              quantity: logToDelete.quantity,
              initial_quantity: logToDelete.quantity,
              created_at: new Date().toISOString(),
              expiration_date: null
            });
          }
        }
        
        const totalAvailable = updatedBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);

        batch.update(itemRef, {
          quantity: totalAvailable,
          batches: updatedBatches,
          updated_at: serverTimestamp()
        });
      }
      batch.delete(doc(db, logCollectionName, logToDelete.id));
      
      await batch.commit();
      await logAudit('DELETE', 'SHIPMENT', logToDelete.id, logToDelete.item_name, `Deleted shipment of ${logToDelete.quantity} units`, currentUser?.uid || 'unknown', logToDelete.batches_deducted ? logToDelete.batches_deducted.map((b: any) => b.sku).join(', ') : undefined);
      
      setShowDeleteModal(false);
      setLogToDelete(null);
    } catch (error) {
      console.error("Error deleting log:", error);
      setError("Failed to delete log: " + (error as Error).message);
    }
  };

  const handleClearAllLogs = async () => {
    try {
      for (const log of logs) {
        const col = log.type === 'finished' ? 'outbound_logs_finished' : 'outbound_logs_raw';
        await deleteDoc(doc(db, col, log.id));
      }
      await logAudit('DELETE', 'SHIPMENT', 'ALL', 'All Shipments', `Cleared all shipment logs`, currentUser?.uid || 'unknown');
      setShowClearAllModal(false);
    } catch (error) {
      console.error("Error clearing logs:", error);
      setError("Failed to clear logs: " + (error as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Outbound Shipments</h1>
          <p className="text-sm text-gray-500">Ship products or raw materials to clients</p>
        </div>
        <div className="flex space-x-3">
          <button
            onClick={() => setShowClearAllModal(true)}
            disabled={logs.length === 0}
            className="flex items-center px-4 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4 mr-2" />
            <span className="hidden sm:inline">Clear All Logs</span>
            <span className="sm:hidden">Clear</span>
          </button>
          <button
            onClick={() => setShowShipModal(true)}
            className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
          >
            <Truck className="w-4 h-4 mr-2" />
            <span className="hidden sm:inline">New Shipment</span>
            <span className="sm:hidden">New</span>
          </button>
        </div>
      </div>

      <div className="bg-white shadow rounded-lg overflow-hidden">
        <div className="px-4 py-5 sm:px-6 border-b border-gray-200">
          <h3 className="text-lg leading-6 font-medium text-gray-900">Shipment History</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider hidden sm:table-cell">Date</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider hidden md:table-cell">Type</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Item / Destination</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Qty</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {loading ? (
                <tr><td colSpan={5} className="px-6 py-4 text-center text-gray-500">Loading...</td></tr>
              ) : logs.length === 0 ? (
                <tr><td colSpan={5} className="px-6 py-4 text-center text-gray-500">No shipments found.</td></tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 hidden sm:table-cell">
                      {log.timestamp ? new Date(log.timestamp.toDate()).toLocaleString() : 'Pending...'}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 hidden md:table-cell">
                      <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${log.type === 'finished' ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
                        {log.type === 'finished' ? 'Finished Product' : 'Raw Material'}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                      <div className="font-bold">{log.item_name || 'Unknown Item'}</div>
                      <div className="text-xs text-gray-500 mt-0.5 sm:hidden">
                        {log.timestamp ? new Date(log.timestamp.toDate()).toLocaleDateString() : 'Pending...'}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold md:hidden ${log.type === 'finished' ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
                          {log.type === 'finished' ? 'Finished' : 'Raw'}
                        </span>
                        <span className="bg-gray-100 px-1.5 py-0.5 rounded text-[10px] text-gray-600 sm:hidden">
                          To: {log.destination}
                        </span>
                      </div>
                      <div className="hidden sm:block text-xs text-gray-500 mt-1">
                        To: {log.destination}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 font-semibold text-red-600">
                      -{log.quantity}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <div className="flex items-center justify-end space-x-1 sm:space-x-3">
                        {log.status !== 'voided' && (userRole === 'admin' || userRole === 'COO' || log.shipped_by === currentUser?.uid) && (
                          <button
                            onClick={() => handleVoidAction(log.id, log.type === 'finished' ? 'outbound_logs_finished' : 'outbound_logs_raw', log.shipped_by)}
                            className="text-red-600 hover:text-red-900 p-2 rounded-full hover:bg-red-50 transition-colors"
                            title="Void"
                          >
                            <XCircle className="w-5 h-5" />
                          </button>
                        )}
                        <button
                          onClick={() => { setLogToDelete(log); setShowDeleteModal(true); }}
                          className="text-red-600 hover:text-red-900 p-2 rounded-full hover:bg-red-50 transition-colors"
                          title="Delete Log & Revert Stock"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Ship Modal */}
      {showShipModal && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-6">
            <h2 className="text-lg font-medium mb-4">New Shipment</h2>
            
            {error && (
              <div className="mb-4 bg-red-50 p-3 rounded-md flex items-start">
                <AlertCircle className="h-5 w-5 text-red-400 mr-2 mt-0.5" />
                <p className="text-sm text-red-700">{error}</p>
              </div>
            )}

            <form onSubmit={handleShip} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Shipment Type</label>
                <div className="mt-2 flex space-x-4">
                  <label className="inline-flex items-center">
                    <input type="radio" className="form-radio text-blue-600" name="shipType" value="finished" checked={shipType === 'finished'} onChange={() => { setShipType('finished'); setSelectedItem(null); }} />
                    <span className="ml-2">Finished Product</span>
                  </label>
                  <label className="inline-flex items-center">
                    <input type="radio" className="form-radio text-blue-600" name="shipType" value="raw" checked={shipType === 'raw'} onChange={() => { setShipType('raw'); setSelectedItem(null); }} />
                    <span className="ml-2">Raw Material</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">Select Item</label>
                <select 
                  required
                  className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                  onChange={(e) => {
                    const item = getItemsList().find(p => p.id === e.target.value);
                    setSelectedItem(item);
                    setSelectedBatchSku('AUTO');
                  }}
                  value={selectedItem?.id || ""}
                >
                  <option value="" disabled>Select an item...</option>
                  {getItemsList().map(p => (
                    <option key={p.id} value={p.id}>{p.name} (Stock: {p.quantity})</option>
                  ))}
                </select>
              </div>

              {selectedItem && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700">Select Batch / SKU</label>
                    <select 
                      className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                      value={selectedBatchSku}
                      onChange={(e) => setSelectedBatchSku(e.target.value)}
                    >
                      <option value="AUTO">Auto (FIFO)</option>
                      {selectedItem.batches?.filter((b: any) => b.quantity > 0).map((b: any) => (
                        <option key={b.sku} value={b.sku}>
                          {b.sku} (Available: {b.quantity} {selectedItem.unit})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700">Quantity to Ship ({selectedItem.unit})</label>
                    <input type="number" name="quantity" min="0.01" step="0.01" max={selectedItem.quantity} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700">Destination / Client</label>
                    <input type="text" name="destination" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                  </div>
                </>
              )}

              <div className="mt-5 sm:mt-6 flex space-x-3">
                <button type="button" onClick={() => { setShowShipModal(false); setError(''); setSelectedItem(null); setSelectedBatchSku('AUTO'); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button type="submit" disabled={!selectedItem} className="flex-1 bg-blue-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">Ship</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Single Log Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-6">
            <div className="flex items-center justify-center w-12 h-12 mx-auto bg-red-100 rounded-full mb-4">
              <AlertCircle className="h-6 w-6 text-red-600" />
            </div>
            <h2 className="text-lg font-medium text-center mb-2">Delete Shipment Log</h2>
            <p className="text-sm text-gray-500 text-center mb-4">
              Are you sure you want to delete this shipment log? This will revert the stock back to inventory.
            </p>
            <div className="mt-5 sm:mt-6 flex space-x-3">
              <button
                type="button"
                onClick={() => { setShowDeleteModal(false); setLogToDelete(null); }}
                className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteLog}
                className="flex-1 bg-red-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-red-700"
              >
                Delete & Revert
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear All Logs Modal */}
      {showClearAllModal && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-6">
            <div className="flex items-center justify-center w-12 h-12 mx-auto bg-red-100 rounded-full mb-4">
              <AlertCircle className="h-6 w-6 text-red-600" />
            </div>
            <h2 className="text-lg font-medium text-center mb-2">Clear All Logs</h2>
            <p className="text-sm text-gray-500 text-center mb-4">
              Are you sure you want to clear ALL shipment logs? This will NOT revert stock. This action cannot be undone.
            </p>
            <div className="mt-5 sm:mt-6 flex space-x-3">
              <button
                type="button"
                onClick={() => setShowClearAllModal(false)}
                className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleClearAllLogs}
                className="flex-1 bg-red-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-red-700"
              >
                Clear All
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
