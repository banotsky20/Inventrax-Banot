import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, addDoc, doc, updateDoc, deleteDoc, serverTimestamp, increment, getDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { Factory, AlertCircle, Edit2, Trash2, XCircle } from 'lucide-react';
import { logAudit } from '../utils/audit';
import { generateNextSku } from '../utils/sku';

export default function Production() {
  const [products, setProducts] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showProduceModal, setShowProduceModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<any>(null);
  const [logToEdit, setLogToEdit] = useState<any>(null);
  const [logToDelete, setLogToDelete] = useState<any>(null);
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

    const unsubMaterials = onSnapshot(collection(db, 'raw_materials'), (snapshot) => {
      setMaterials(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => {
      console.error('Error in raw_materials snapshot listener:', error);
    });

    const unsubLogs = onSnapshot(collection(db, 'production_logs'), (snapshot) => {
      setLogs(snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() as any) })).sort((a: any, b: any) => {
        // Sort by timestamp descending
        const timeA = a.timestamp?.toMillis() || 0;
        const timeB = b.timestamp?.toMillis() || 0;
        return timeB - timeA;
      }));
      setLoading(false);
    }, (error) => {
      console.error('Error in production_logs snapshot listener:', error);
      setLoading(false);
    });

    return () => {
      unsubProducts();
      unsubMaterials();
      unsubLogs();
    };
  }, []);

  const handleProduce = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    if (!selectedProduct) return;
    
    const formData = new FormData(e.currentTarget);
    const qtyToProduce = Number(formData.get('quantity'));
    const manualSku = formData.get('sku') as string;
    
    try {
      const batch = writeBatch(db);
      
      // 1. Check raw materials availability and deduct
      const rawMaterialsUsed = [];
      for (const item of selectedProduct.bom) {
        const requiredQty = item.qty * qtyToProduce;
        const rawRef = doc(db, 'raw_materials', item.raw_id);
        const rawSnap = await getDoc(rawRef);
        
        if (!rawSnap.exists()) {
          throw new Error(`Raw material ${item.raw_id} not found`);
        }
        
        const rawData = rawSnap.data();
        const updatedBatches = [...(rawData.batches || [])];
        const totalAvailable = updatedBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);

        if (totalAvailable < requiredQty) {
          throw new Error(`Insufficient stock for ${rawData.name}. Need ${requiredQty}, have ${totalAvailable}`);
        }

        let remainingToDeduct = requiredQty;
        const batchesDeducted = [];

        for (let i = 0; i < updatedBatches.length; i++) {
          if (remainingToDeduct <= 0) break;
          if (updatedBatches[i].quantity > 0) {
            const deduct = Math.min(updatedBatches[i].quantity, remainingToDeduct);
            updatedBatches[i].quantity -= deduct;
            remainingToDeduct -= deduct;
            batchesDeducted.push({ sku: updatedBatches[i].sku, qty: deduct });
          }
        }

        if (remainingToDeduct > 0) {
          throw new Error(`Insufficient stock in batches for ${rawData.name}.`);
        }
        
        batch.update(rawRef, {
          quantity: totalAvailable - requiredQty,
          batches: updatedBatches,
          updated_at: serverTimestamp()
        });
        
        rawMaterialsUsed.push({ raw_id: item.raw_id, qty: requiredQty, batches: batchesDeducted });
      }

      // 2. Add to finished product stock with batch tracking
      const productRef = doc(db, 'finished_products', selectedProduct.id);
      const productSnap = await getDoc(productRef);
      if (!productSnap.exists()) {
        throw new Error("Finished product not found");
      }
      const productData = productSnap.data();
      const currentBatches = [...(productData.batches || [])];
      const expirationDate = formData.get('expirationDate') as string;
      
      let sku = manualSku;
      if (!sku) {
        const lastBatch = currentBatches.length > 0 ? currentBatches[currentBatches.length - 1] : null;
        const seq = (productData.next_sku_sequence || 1);
        sku = generateNextSku(selectedProduct.name, lastBatch?.sku, seq);
      }

      const newBatch = {
        sku,
        quantity: qtyToProduce,
        initial_quantity: qtyToProduce,
        created_at: new Date().toISOString(),
        expiration_date: expirationDate || null
      };
      
      currentBatches.push(newBatch);
      const newTotalQty = currentBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);

      batch.update(productRef, {
        quantity: newTotalQty,
        batches: currentBatches,
        next_sku_sequence: increment(1),
        updated_at: serverTimestamp()
      });

      // 3. Create production log
      const logRef = doc(collection(db, 'production_logs'));
      batch.set(logRef, {
        finished_product_id: selectedProduct.id,
        product_name: selectedProduct.name,
        raw_materials_used: rawMaterialsUsed,
        quantity_produced: qtyToProduce,
        batch_sku: newBatch.sku,
        produced_by: currentUser?.uid,
        timestamp: serverTimestamp()
      });

      // Commit all changes atomically
      await batch.commit();

      await logAudit('PRODUCE', 'PRODUCTION_RUN', logRef.id, selectedProduct.name, `Produced ${qtyToProduce} units (SKU: ${sku})`, currentUser?.uid || 'unknown', logRef.id);

      setShowProduceModal(false);
      setSelectedProduct(null);
    } catch (err: any) {
      console.error("Error in production: ", err);
      setError(err.message || 'Failed to complete production');
    }
  };

  const confirmEdit = (log: any) => {
    setLogToEdit(log);
    setShowEditModal(true);
  };

  const confirmDelete = (log: any) => {
    setLogToDelete(log);
    setShowDeleteModal(true);
  };

  const handleEditProduction = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    if (!logToEdit) return;
    
    const formData = new FormData(e.currentTarget);
    const newQty = Number(formData.get('quantity'));
    const oldQty = logToEdit.quantity_produced;
    
    if (newQty === oldQty) {
      setShowEditModal(false);
      setLogToEdit(null);
      return;
    }
    
    try {
      const batch = writeBatch(db);
      const qtyDiff = newQty - oldQty;
      
      // 1. Adjust finished product stock batch
      const productRef = doc(db, 'finished_products', logToEdit.finished_product_id);
      const productSnap = await getDoc(productRef);
      if (productSnap.exists()) {
        const productData = productSnap.data();
        const updatedProductBatches = [...(productData.batches || [])];
        const batchIndex = updatedProductBatches.findIndex(b => b.sku === logToEdit.batch_sku);
        
        if (batchIndex !== -1) {
          // Check if we have enough to reduce (if qtyDiff is negative)
          if (qtyDiff < 0 && updatedProductBatches[batchIndex].quantity < Math.abs(qtyDiff)) {
            throw new Error(`Cannot reduce production quantity. Some items from this batch have already been shipped.`);
          }
          updatedProductBatches[batchIndex].quantity += qtyDiff;
          updatedProductBatches[batchIndex].initial_quantity = newQty;
        } else {
          // If batch missing, recreate it (shouldn't happen normally)
          updatedProductBatches.push({
            sku: logToEdit.batch_sku || `FP-RECOVERED-${Date.now()}`,
            quantity: newQty,
            initial_quantity: newQty,
            created_at: new Date().toISOString(),
            expiration_date: null
          });
        }

        const newTotalProductQty = updatedProductBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);
        batch.update(productRef, {
          quantity: newTotalProductQty,
          batches: updatedProductBatches,
          updated_at: serverTimestamp()
        });
      }

      // 2. Adjust raw materials stock
      const newRawMaterialsUsed = [];
      for (const item of logToEdit.raw_materials_used) {
        // Calculate the per-unit raw material requirement based on the old log
        const perUnitQty = item.qty / oldQty;
        const newTotalQty = perUnitQty * newQty;
        
        const rawRef = doc(db, 'raw_materials', item.raw_id);
        const rawSnap = await getDoc(rawRef);
        
        if (!rawSnap.exists()) {
          throw new Error(`Raw material ${item.raw_id} not found`);
        }
        
        const rawData = rawSnap.data();
        const updatedBatches = [...(rawData.batches || [])];

        // Revert old deduction
        if (item.batches) {
          for (const b of item.batches) {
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
            updatedBatches[0].quantity += item.qty;
          } else {
            updatedBatches.push({
              sku: `RESTORED-${Date.now()}`,
              quantity: item.qty,
              initial_quantity: item.qty,
              created_at: new Date().toISOString(),
              expiration_date: null
            });
          }
        }

        const totalAvailable = updatedBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);

        // Deduct new amount
        let remainingToDeduct = newTotalQty;
        const newBatchesDeducted = [];
        for (let i = 0; i < updatedBatches.length; i++) {
          if (remainingToDeduct <= 0) break;
          if (updatedBatches[i].quantity > 0) {
            const deduct = Math.min(updatedBatches[i].quantity, remainingToDeduct);
            updatedBatches[i].quantity -= deduct;
            remainingToDeduct -= deduct;
            newBatchesDeducted.push({ sku: updatedBatches[i].sku, qty: deduct });
          }
        }

        if (remainingToDeduct > 0) {
          throw new Error(`Insufficient stock for ${rawData.name}. Need ${newTotalQty}, have ${totalAvailable}`);
        }
        
        batch.update(rawRef, {
          quantity: totalAvailable - newTotalQty,
          batches: updatedBatches,
          updated_at: serverTimestamp()
        });
        
        newRawMaterialsUsed.push({ raw_id: item.raw_id, qty: newTotalQty, batches: newBatchesDeducted });
      }

      // 3. Update the log
      const logRef = doc(db, 'production_logs', logToEdit.id);
      batch.update(logRef, {
        quantity_produced: newQty,
        raw_materials_used: newRawMaterialsUsed,
        updated_at: serverTimestamp()
      });

      await batch.commit();

      await logAudit('UPDATE', 'PRODUCTION_RUN', logToEdit.id, logToEdit.product_name, `Updated production run from ${oldQty} to ${newQty} units`, currentUser?.uid || 'unknown', logToEdit.id);

      setShowEditModal(false);
      setLogToEdit(null);
    } catch (err: any) {
      console.error("Error editing production log: ", err);
      setError(err.message || 'Failed to edit production log');
    }
  };

  const handleDeleteProduction = async () => {
    if (!logToDelete) return;
    setError('');
    
    try {
      const batch = writeBatch(db);
      
      // 1. Revert finished product stock batch
      const productRef = doc(db, 'finished_products', logToDelete.finished_product_id);
      const productSnap = await getDoc(productRef);
      if (productSnap.exists()) {
        const productData = productSnap.data();
        const updatedProductBatches = [...(productData.batches || [])];
        const batchIndex = updatedProductBatches.findIndex(b => b.sku === logToDelete.batch_sku);
        
        if (batchIndex !== -1) {
          // If some were shipped, we can only remove what's left
          if (updatedProductBatches[batchIndex].quantity < logToDelete.quantity_produced) {
            // Some were shipped. We'll just remove the batch and the total quantity will drop by what was left.
            // Or we could throw an error. Let's throw an error to be safe.
            throw new Error(`Cannot delete production run. Some items from this batch have already been shipped.`);
          }
          updatedProductBatches.splice(batchIndex, 1);
        }

        const newTotalProductQty = updatedProductBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);
        batch.update(productRef, {
          quantity: newTotalProductQty,
          batches: updatedProductBatches,
          updated_at: serverTimestamp()
        });
      }

      // 2. Revert raw materials stock
      for (const item of logToDelete.raw_materials_used) {
        const rawRef = doc(db, 'raw_materials', item.raw_id);
        const rawSnap = await getDoc(rawRef);
        if (rawSnap.exists()) {
          const rawData = rawSnap.data();
          const updatedBatches = [...(rawData.batches || [])];

          if (item.batches) {
            for (const b of item.batches) {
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
              updatedBatches[0].quantity += item.qty;
            } else {
              updatedBatches.push({
                sku: `RESTORED-${Date.now()}`,
                quantity: item.qty,
                initial_quantity: item.qty,
                created_at: new Date().toISOString(),
                expiration_date: null
              });
            }
          }

          const totalAvailable = updatedBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);

          batch.update(rawRef, {
            quantity: totalAvailable,
            batches: updatedBatches,
            updated_at: serverTimestamp()
          });
        }
      }

      // 3. Delete the log
      const logRef = doc(db, 'production_logs', logToDelete.id);
      batch.delete(logRef);

      await batch.commit();

      await logAudit('DELETE', 'PRODUCTION_RUN', logToDelete.id, logToDelete.product_name, `Deleted production run of ${logToDelete.quantity_produced} units`, currentUser?.uid || 'unknown', logToDelete.id);

      setShowDeleteModal(false);
      setLogToDelete(null);
    } catch (err: any) {
      console.error("Error deleting production log: ", err);
      setError(err.message || 'Failed to delete production log');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Production</h1>
          <p className="text-sm text-gray-500">Produce finished goods and view production history</p>
        </div>
        <button
          onClick={() => setShowProduceModal(true)}
          className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
        >
          <Factory className="w-4 h-4 mr-2" />
          New Production Run
        </button>
      </div>

      <div className="bg-white shadow rounded-lg overflow-hidden">
        <div className="px-4 py-5 sm:px-6 border-b border-gray-200">
          <h3 className="text-lg leading-6 font-medium text-gray-900">Production History</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider hidden sm:table-cell">Date</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Product / SKU</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Qty Produced</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider hidden md:table-cell">Raw Materials (Batches)</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {loading ? (
                <tr><td colSpan={5} className="px-6 py-4 text-center text-gray-500">Loading...</td></tr>
              ) : logs.length === 0 ? (
                <tr><td colSpan={5} className="px-6 py-4 text-center text-gray-500">No production logs found.</td></tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 hidden sm:table-cell">
                      {log.timestamp ? new Date(log.timestamp.toDate()).toLocaleString() : 'Pending...'}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                      <div className="font-bold">{log.product_name || 'Unknown Product'}</div>
                      <div className="text-xs text-gray-500 font-mono mt-0.5">{log.batch_sku || 'No SKU'}</div>
                      <div className="sm:hidden mt-1 text-xs text-gray-500 flex items-center">
                        <span className="bg-gray-100 px-1.5 py-0.5 rounded text-[10px]">
                          {log.timestamp ? new Date(log.timestamp.toDate()).toLocaleDateString() : 'Pending...'}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 font-semibold text-green-600">
                      +{log.quantity_produced}
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-500 hidden md:table-cell">
                      <div className="max-w-xs overflow-hidden text-ellipsis">
                        {log.raw_materials_used?.map((rm: any, idx: number) => (
                          <div key={idx} className="mb-1 last:mb-0">
                            <span className="font-medium">{materials.find(m => m.id === rm.raw_id)?.name || 'Unknown'}:</span>
                            <div className="pl-2 flex flex-wrap gap-1">
                              {rm.batches?.map((b: any, bIdx: number) => (
                                <span key={bIdx} className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-800 border border-gray-200">
                                  {b.sku} ({b.qty})
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <div className="flex items-center justify-end space-x-1 sm:space-x-3">
                        {log.status !== 'voided' && (userRole === 'admin' || userRole === 'COO' || log.produced_by === currentUser?.uid) && (
                          <button
                            onClick={() => handleVoidAction(log.id, 'production_logs', log.produced_by)}
                            className="text-red-600 hover:text-red-900 p-2 rounded-full hover:bg-red-50 transition-colors"
                            title="Void"
                          >
                            <XCircle className="w-5 h-5" />
                          </button>
                        )}
                        <button
                          onClick={() => confirmEdit(log)}
                          className="text-gray-600 hover:text-gray-900 p-2 rounded-full hover:bg-gray-50 transition-colors"
                          title="Edit"
                        >
                          <Edit2 className="w-5 h-5" />
                        </button>
                        <button
                          onClick={() => confirmDelete(log)}
                          className="text-red-600 hover:text-red-900 p-2 rounded-full hover:bg-red-50 transition-colors"
                          title="Delete"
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

      {/* Produce Modal */}
      {showProduceModal && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-6">
            <h2 className="text-lg font-medium mb-4">New Production Run</h2>
            
            {error && (
              <div className="mb-4 bg-red-50 p-3 rounded-md flex items-start">
                <AlertCircle className="h-5 w-5 text-red-400 mr-2 mt-0.5" />
                <p className="text-sm text-red-700">{error}</p>
              </div>
            )}

            <form onSubmit={handleProduce} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Select Product</label>
                <select 
                  required
                  className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                  onChange={(e) => {
                    const prod = products.find(p => p.id === e.target.value);
                    setSelectedProduct(prod);
                  }}
                  defaultValue=""
                >
                  <option value="" disabled>Select a product...</option>
                  {products.map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              
              {selectedProduct && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700">Quantity to Produce ({selectedProduct.unit})</label>
                    <input type="number" name="quantity" min="1" step="1" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700">Batch SKU (Optional)</label>
                    <input type="text" name="sku" placeholder="Leave blank for auto-generate" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                    <p className="mt-1 text-xs text-gray-500">If blank, system will auto-generate based on last batch.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700">Expiration Date (Optional)</label>
                    <input type="date" name="expirationDate" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                  </div>
                </>
              )}

              <div className="mt-5 sm:mt-6 flex space-x-3">
                <button type="button" onClick={() => { setShowProduceModal(false); setError(''); setSelectedProduct(null); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button type="submit" disabled={!selectedProduct} className="flex-1 bg-blue-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">Produce</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Edit Production Modal */}
      {showEditModal && logToEdit && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-6">
            <h2 className="text-lg font-medium mb-4">Edit Production Run</h2>
            
            {error && (
              <div className="mb-4 bg-red-50 p-3 rounded-md flex items-start">
                <AlertCircle className="h-5 w-5 text-red-400 mr-2 mt-0.5" />
                <p className="text-sm text-red-700">{error}</p>
              </div>
            )}

            <form onSubmit={handleEditProduction} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Product</label>
                <input type="text" disabled value={logToEdit.product_name} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 bg-gray-50 text-gray-500 sm:text-sm" />
                <p className="mt-1 text-xs text-gray-500">Product cannot be changed. Delete and recreate if needed.</p>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700">Quantity Produced</label>
                <input type="number" name="quantity" min="1" step="1" defaultValue={logToEdit.quantity_produced} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                <p className="mt-1 text-xs text-gray-500">Raw materials will be automatically adjusted based on the new quantity.</p>
              </div>

              <div className="mt-5 sm:mt-6 flex space-x-3">
                <button type="button" onClick={() => { setShowEditModal(false); setError(''); setLogToEdit(null); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button type="submit" className="flex-1 bg-blue-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-blue-700">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteModal && logToDelete && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-4 sm:p-6">
            <h2 className="text-lg font-medium text-gray-900 mb-4">Confirm Delete</h2>
            
            {error && (
              <div className="mb-4 bg-red-50 p-3 rounded-md flex items-start">
                <AlertCircle className="h-5 w-5 text-red-400 mr-2 mt-0.5" />
                <p className="text-sm text-red-700">{error}</p>
              </div>
            )}

            <p className="text-sm text-gray-500 mb-6">
              Are you sure you want to delete the production run of <strong>{logToDelete.quantity_produced} units of {logToDelete.product_name}</strong>? 
              <br/><br/>
              This will deduct the finished products from stock and return the used raw materials to inventory.
            </p>
            <div className="flex space-x-3">
              <button type="button" onClick={() => { setShowDeleteModal(false); setError(''); setLogToDelete(null); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
              <button type="button" onClick={handleDeleteProduction} className="flex-1 bg-red-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-red-700">Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
