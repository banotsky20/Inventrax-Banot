import React, { useState, useEffect } from 'react';
import { Plus, PackageMinus, Search, Edit2, Trash2, ChevronDown, ChevronRight, PackagePlus, Package } from 'lucide-react';
import { collection, onSnapshot, addDoc, doc, updateDoc, deleteDoc, serverTimestamp, increment, arrayUnion, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { logAudit } from '../utils/audit';
import { generateNextSku } from '../utils/sku';
import RestockModal from '../components/RestockModal';

export default function RawMaterials() {
  const [materials, setMaterials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showOutboundModal, setShowOutboundModal] = useState(false);
  const [showRestockModal, setShowRestockModal] = useState(false);
  const [showBatchesModal, setShowBatchesModal] = useState(false);
  const [selectedMaterial, setSelectedMaterial] = useState<any>(null);
  const [error, setError] = useState('');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [userRole, setUserRole] = useState<string>('');

  const toggleRow = (id: string) => {
    setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
  };
  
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

  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, 'raw_materials'), (snapshot) => {
      const data = snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() as any) }));
      data.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      setMaterials(data);
      setLoading(false);
    }, (error) => {
      console.error('Error in raw_materials snapshot listener:', error);
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  const handleAddMaterial = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const name = formData.get('name') as string;
    const category = formData.get('category') as string;
    const qty = Number(formData.get('quantity'));
    const unit = formData.get('unit') as string;
    const expirationDate = formData.get('expiration_date') as string;
    const manualSku = formData.get('sku') as string;
    
    try {
      const existingMaterial = materials.find(m => m.name.toLowerCase() === name.toLowerCase());
      let docId = '';
      let sku = '';

      if (existingMaterial) {
        sku = manualSku;
        if (!sku) {
          const lastBatch = existingMaterial.batches && existingMaterial.batches.length > 0 ? existingMaterial.batches[existingMaterial.batches.length - 1] : null;
          const seq = existingMaterial.next_sku_sequence || 1;
          sku = generateNextSku(name, lastBatch?.sku, seq);
        }

        const newBatch = {
          sku,
          quantity: qty,
          initial_quantity: qty,
          expiration_date: expirationDate || null,
          created_at: new Date().toISOString()
        };

        const materialRef = doc(db, 'raw_materials', existingMaterial.id);
        await updateDoc(materialRef, {
          quantity: increment(qty),
          next_sku_sequence: increment(1),
          batches: arrayUnion(newBatch),
          updated_at: serverTimestamp()
        });
        docId = existingMaterial.id;
      } else {
        sku = manualSku;
        if (!sku) {
          sku = generateNextSku(name, undefined, 1);
        }

        const newBatch = {
          sku,
          quantity: qty,
          initial_quantity: qty,
          expiration_date: expirationDate || null,
          created_at: new Date().toISOString()
        };

        const docRef = await addDoc(collection(db, 'raw_materials'), {
          name,
          category,
          unit,
          quantity: qty,
          next_sku_sequence: 2,
          batches: [newBatch],
          created_at: serverTimestamp(),
          updated_at: serverTimestamp()
        });
        docId = docRef.id;
      }
      
      await logAudit('CREATE', 'RAW_MATERIAL', docId, name, `Added stock ${qty} ${unit} (SKU: ${sku})${expirationDate ? ` (Exp: ${expirationDate})` : ''}`, currentUser?.uid || 'unknown', sku);
      
      setShowAddModal(false);
    } catch (error) {
      console.error("Error adding document: ", error);
    }
  };

  const handleEditMaterial = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedMaterial) return;
    
    const formData = new FormData(e.currentTarget);
    const newName = formData.get('name') as string;
    const newCategory = formData.get('category') as string;
    const newUnit = formData.get('unit') as string;
    
    try {
      const materialRef = doc(db, 'raw_materials', selectedMaterial.id);
      await updateDoc(materialRef, {
        name: newName,
        category: newCategory,
        unit: newUnit,
        updated_at: serverTimestamp()
      });
      
      await logAudit('UPDATE', 'RAW_MATERIAL', selectedMaterial.id, newName, `Updated raw material details`, currentUser?.uid || 'unknown');
      
      setShowEditModal(false);
      setSelectedMaterial(null);
    } catch (error) {
      console.error("Error updating document: ", error);
    }
  };

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [materialToDelete, setMaterialToDelete] = useState<any>(null);

  const confirmDelete = (material: any) => {
    setMaterialToDelete(material);
    setShowDeleteModal(true);
  };

  const handleDeleteMaterial = async () => {
    if (!materialToDelete) return;
    
    try {
      await deleteDoc(doc(db, 'raw_materials', materialToDelete.id));
      await logAudit('DELETE', 'RAW_MATERIAL', materialToDelete.id, materialToDelete.name, `Deleted raw material`, currentUser?.uid || 'unknown');
      setShowDeleteModal(false);
      setMaterialToDelete(null);
    } catch (error) {
      console.error("Error deleting document: ", error);
    }
  };

  const handleOutboundStock = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    if (!selectedMaterial) return;
    
    const formData = new FormData(e.currentTarget);
    const qty = Number(formData.get('quantity'));
    const reason = formData.get('reason');
    
    if (selectedMaterial.quantity < qty) {
      setError(`Insufficient stock. You only have ${selectedMaterial.quantity} ${selectedMaterial.unit}.`);
      return;
    }
    
    try {
      const materialRef = doc(db, 'raw_materials', selectedMaterial.id);
      const rawSnap = await getDoc(materialRef);
      const rawData = rawSnap.data();
      const updatedBatches = [...(rawData?.batches || [])];
      const totalAvailable = updatedBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);
      
      if (totalAvailable < qty) {
        setError(`Insufficient stock in batches. You only have ${totalAvailable} ${selectedMaterial.unit}.`);
        return;
      }

      let remainingToDeduct = qty;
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
        setError(`Insufficient stock in batches to complete outbound.`);
        return;
      }

      // Create outbound log
      await addDoc(collection(db, 'outbound_logs_raw'), {
        raw_material_id: selectedMaterial.id,
        item_name: selectedMaterial.name,
        quantity: qty,
        batches_deducted: batchesDeducted,
        destination: reason, // Using destination field for reason
        shipped_by: currentUser?.uid,
        timestamp: serverTimestamp()
      });

      // Update raw material stock
      await updateDoc(materialRef, {
        quantity: totalAvailable - qty,
        batches: updatedBatches,
        updated_at: serverTimestamp()
      });

      await logAudit('SHIP', 'RAW_MATERIAL', selectedMaterial.id, selectedMaterial.name, `Outbound ${qty} ${selectedMaterial.unit} for: ${reason}`, currentUser?.uid || 'unknown', batchesDeducted.map(b => b.sku).join(', '));

      setShowOutboundModal(false);
      setSelectedMaterial(null);
    } catch (error) {
      console.error("Error logging outbound stock: ", error);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Raw Materials</h1>
          <p className="text-sm text-gray-500">Manage your raw materials inventory</p>
        </div>
        <button
          onClick={() => setShowAddModal(true)}
          className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
        >
          <Plus className="w-4 h-4 mr-2" />
          Add Material
        </button>
      </div>

      <div className="bg-white shadow-sm border border-gray-100 rounded-2xl overflow-hidden">
        <div className="p-6 border-b border-gray-100 flex items-center justify-between">
          <div className="relative w-full sm:w-64">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-5 w-5 text-gray-400" />
            </div>
            <input
              type="text"
              placeholder="Search materials..."
              className="block w-full pl-10 pr-3 py-2.5 border border-gray-200 rounded-xl leading-5 bg-gray-50 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 sm:text-sm transition-all"
            />
          </div>
        </div>
        
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Name</th>
              <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider hidden sm:table-cell">Category</th>
              <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Stock</th>
              <th className="px-6 py-4 text-center text-xs font-bold text-gray-500 uppercase tracking-wider hidden md:table-cell">Outbound</th>
              <th className="px-6 py-4 text-right text-xs font-bold text-gray-500 uppercase tracking-wider">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {loading ? (
              <tr><td colSpan={5} className="px-6 py-4 text-center text-gray-500">Loading...</td></tr>
            ) : materials.length === 0 ? (
              <tr><td colSpan={5} className="px-6 py-4 text-center text-gray-500">No raw materials found.</td></tr>
            ) : (
              materials.map((material) => (
                <React.Fragment key={material.id}>
                <tr className="hover:bg-gray-50">
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 flex items-center cursor-pointer" onClick={() => toggleRow(material.id)}>
                    {expandedRows[material.id] ? <ChevronDown className="w-4 h-4 mr-2 text-gray-500" /> : <ChevronRight className="w-4 h-4 mr-2 text-gray-500" />}
                    {material.name}
                    <div className="sm:hidden ml-2 text-xs text-gray-500 font-normal">
                      {material.category}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 hidden sm:table-cell">{material.category}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 font-semibold">
                    {material.quantity} {material.unit}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-center text-sm font-medium hidden md:table-cell">
                    <button
                      onClick={() => {
                        setSelectedMaterial(material);
                        setShowOutboundModal(true);
                      }}
                      className="inline-flex items-center px-3 py-1 border border-transparent text-xs font-medium rounded shadow-sm text-white bg-orange-600 hover:bg-orange-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-orange-500"
                      title="Log Outbound (Expired, Damaged, etc.)"
                    >
                      <PackageMinus className="w-3 h-3 mr-1" />
                      Outbound
                    </button>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    <div className="flex items-center justify-end space-x-3">
                      <button
                        onClick={() => {
                          setSelectedMaterial(material);
                          setShowBatchesModal(true);
                        }}
                        className="text-blue-600 hover:text-blue-900 p-2"
                        title="View Batches"
                      >
                        <Package className="w-5 h-5" />
                      </button>
                      <button
                        onClick={() => {
                          setSelectedMaterial(material);
                          setShowRestockModal(true);
                        }}
                        className="text-green-600 hover:text-green-900 p-2"
                        title="Restock"
                      >
                        <PackagePlus className="w-5 h-5" />
                      </button>
                      <button
                        onClick={() => {
                          setSelectedMaterial(material);
                          setShowOutboundModal(true);
                        }}
                        className="md:hidden text-orange-600 hover:text-orange-900 p-2"
                        title="Outbound"
                      >
                        <PackageMinus className="w-5 h-5" />
                      </button>
                      <button
                        onClick={() => {
                          setSelectedMaterial(material);
                          setShowEditModal(true);
                        }}
                        className="text-gray-600 hover:text-gray-900 p-2"
                        title="Edit"
                      >
                        <Edit2 className="w-5 h-5" />
                      </button>
                      {userRole === 'admin' && (
                        <button
                          onClick={() => confirmDelete(material)}
                          className="text-red-600 hover:text-red-900 p-2"
                          title="Delete"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {expandedRows[material.id] && (
                  <tr>
                    <td colSpan={5} className="bg-gray-50 px-6 py-4">
                      <div className="text-sm text-gray-900 font-medium mb-2">Batches (FIFO)</div>
                      <table className="min-w-full divide-y divide-gray-200 border border-gray-200 rounded-md overflow-hidden">
                        <thead className="bg-gray-100">
                          <tr>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">SKU</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Date Added</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Exp Date</th>
                            <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Remaining</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                          {(material.batches || []).filter((b: any) => b.quantity > 0).map((batch: any, idx: number) => (
                            <tr key={idx}>
                              <td className="px-4 py-2 text-sm text-gray-900">{batch.sku}</td>
                              <td className="px-4 py-2 text-sm text-gray-500">{new Date(batch.created_at).toLocaleDateString()}</td>
                              <td className="px-4 py-2 text-sm text-gray-500">{batch.expiration_date ? new Date(batch.expiration_date).toLocaleDateString() : '-'}</td>
                              <td className="px-4 py-2 text-sm font-medium text-gray-900">{batch.quantity} / {batch.initial_quantity}</td>
                            </tr>
                          ))}
                          {(!material.batches || material.batches.filter((b: any) => b.quantity > 0).length === 0) && (
                            <tr><td colSpan={4} className="px-4 py-2 text-sm text-gray-500 text-center">No active batches</td></tr>
                          )}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>

      {/* Batches Modal */}
      {showBatchesModal && selectedMaterial && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-2xl w-full p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-medium mb-4">Batches for {selectedMaterial.name}</h2>
            <table className="min-w-full divide-y divide-gray-200 border border-gray-200 rounded-md overflow-hidden">
              <thead className="bg-gray-100">
                <tr>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">SKU</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Date Added</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Exp Date</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Remaining / Initial</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {(selectedMaterial.batches || []).filter((b: any) => b.quantity > 0).map((batch: any, idx: number) => (
                  <tr key={idx}>
                    <td className="px-4 py-2 text-sm text-gray-900">{batch.sku}</td>
                    <td className="px-4 py-2 text-sm text-gray-500">{new Date(batch.created_at).toLocaleDateString()}</td>
                    <td className="px-4 py-2 text-sm text-gray-500">{batch.expiration_date ? new Date(batch.expiration_date).toLocaleDateString() : '-'}</td>
                    <td className="px-4 py-2 text-sm font-medium text-gray-900">{batch.quantity} / {batch.initial_quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-5 flex justify-end">
              <button type="button" onClick={() => { setShowBatchesModal(false); setSelectedMaterial(null); }} className="bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Add Material Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-4 sm:p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-medium mb-4">Add Raw Material</h2>
            <form onSubmit={handleAddMaterial} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Name</label>
                <input type="text" name="name" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Category</label>
                <select name="category" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm">
                  <option value="">Select a category</option>
                  <option value="Metals & Alloys">Metals & Alloys</option>
                  <option value="Plastics & Polymers">Plastics & Polymers</option>
                  <option value="Wood & Timber">Wood & Timber</option>
                  <option value="Textiles & Fabrics">Textiles & Fabrics</option>
                  <option value="Chemicals & Solvents">Chemicals & Solvents</option>
                  <option value="Food & Beverage Ingredients">Food & Beverage Ingredients</option>
                  <option value="Electronics & Components">Electronics & Components</option>
                  <option value="Packaging Materials">Packaging Materials</option>
                  <option value="Glass & Ceramics">Glass & Ceramics</option>
                  <option value="Rubber & Elastomers">Rubber & Elastomers</option>
                  <option value="Paper & Pulp">Paper & Pulp</option>
                  <option value="Minerals & Ores">Minerals & Ores</option>
                  <option value="Adhesives & Sealants">Adhesives & Sealants</option>
                  <option value="Oils & Lubricants">Oils & Lubricants</option>
                  <option value="Paints & Coatings">Paints & Coatings</option>
                  <option value="Building Materials">Building Materials</option>
                  <option value="Agricultural Products">Agricultural Products</option>
                  <option value="Miscellaneous">Miscellaneous</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700">Initial Quantity</label>
                  <input type="number" name="quantity" min="0" step="0.01" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700">Unit</label>
                  <select name="unit" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm">
                    <option value="">Select unit</option>
                    <optgroup label="Weight/Mass">
                      <option value="kg">Kilograms (kg)</option>
                      <option value="g">Grams (g)</option>
                      <option value="mg">Milligrams (mg)</option>
                      <option value="lb">Pounds (lb)</option>
                      <option value="oz">Ounces (oz)</option>
                      <option value="ton">Tons (t)</option>
                    </optgroup>
                    <optgroup label="Volume">
                      <option value="liters">Liters (L)</option>
                      <option value="ml">Milliliters (mL)</option>
                      <option value="gal">Gallons (gal)</option>
                      <option value="qt">Quarts (qt)</option>
                      <option value="pt">Pints (pt)</option>
                      <option value="fl oz">Fluid Ounces (fl oz)</option>
                      <option value="m3">Cubic Meters (m³)</option>
                    </optgroup>
                    <optgroup label="Length/Distance">
                      <option value="m">Meters (m)</option>
                      <option value="cm">Centimeters (cm)</option>
                      <option value="mm">Millimeters (mm)</option>
                      <option value="in">Inches (in)</option>
                      <option value="ft">Feet (ft)</option>
                      <option value="yd">Yards (yd)</option>
                    </optgroup>
                    <optgroup label="Area">
                      <option value="m2">Square Meters (m²)</option>
                      <option value="sq ft">Square Feet (sq ft)</option>
                    </optgroup>
                    <optgroup label="Count/Quantity">
                      <option value="pieces">Pieces (pcs)</option>
                      <option value="units">Units</option>
                      <option value="dozen">Dozen</option>
                      <option value="pack">Pack</option>
                      <option value="box">Box</option>
                      <option value="carton">Carton</option>
                      <option value="pallet">Pallet</option>
                      <option value="roll">Roll</option>
                      <option value="pair">Pair</option>
                      <option value="set">Set</option>
                    </optgroup>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Batch SKU (Optional)</label>
                <input type="text" name="sku" placeholder="Leave blank for auto-generate" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                <p className="mt-1 text-xs text-gray-500">If blank, system will auto-generate based on last batch.</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Expiration Date (Optional)</label>
                <input type="date" name="expiration_date" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
              </div>
              <div className="mt-5 sm:mt-6 flex space-x-3">
                <button type="button" onClick={() => setShowAddModal(false)} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button type="submit" className="flex-1 bg-blue-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-blue-700">Save</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Material Modal */}
      {showEditModal && selectedMaterial && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-4 sm:p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-medium mb-4">Edit Raw Material</h2>
            <form onSubmit={handleEditMaterial} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Name</label>
                <input type="text" name="name" defaultValue={selectedMaterial.name} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Category</label>
                <select name="category" defaultValue={selectedMaterial.category} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm">
                  <option value="">Select a category</option>
                  <option value="Metals & Alloys">Metals & Alloys</option>
                  <option value="Plastics & Polymers">Plastics & Polymers</option>
                  <option value="Wood & Timber">Wood & Timber</option>
                  <option value="Textiles & Fabrics">Textiles & Fabrics</option>
                  <option value="Chemicals & Solvents">Chemicals & Solvents</option>
                  <option value="Food & Beverage Ingredients">Food & Beverage Ingredients</option>
                  <option value="Electronics & Components">Electronics & Components</option>
                  <option value="Packaging Materials">Packaging Materials</option>
                  <option value="Glass & Ceramics">Glass & Ceramics</option>
                  <option value="Rubber & Elastomers">Rubber & Elastomers</option>
                  <option value="Paper & Pulp">Paper & Pulp</option>
                  <option value="Minerals & Ores">Minerals & Ores</option>
                  <option value="Adhesives & Sealants">Adhesives & Sealants</option>
                  <option value="Oils & Lubricants">Oils & Lubricants</option>
                  <option value="Paints & Coatings">Paints & Coatings</option>
                  <option value="Building Materials">Building Materials</option>
                  <option value="Agricultural Products">Agricultural Products</option>
                  <option value="Miscellaneous">Miscellaneous</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Unit</label>
                <select name="unit" defaultValue={selectedMaterial.unit} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm">
                  <option value="">Select unit</option>
                  <optgroup label="Weight/Mass">
                    <option value="kg">Kilograms (kg)</option>
                    <option value="g">Grams (g)</option>
                    <option value="mg">Milligrams (mg)</option>
                    <option value="lb">Pounds (lb)</option>
                    <option value="oz">Ounces (oz)</option>
                    <option value="ton">Tons (t)</option>
                  </optgroup>
                  <optgroup label="Volume">
                    <option value="liters">Liters (L)</option>
                    <option value="ml">Milliliters (mL)</option>
                    <option value="gal">Gallons (gal)</option>
                    <option value="qt">Quarts (qt)</option>
                    <option value="pt">Pints (pt)</option>
                    <option value="fl oz">Fluid Ounces (fl oz)</option>
                    <option value="m3">Cubic Meters (m³)</option>
                  </optgroup>
                  <optgroup label="Length/Distance">
                    <option value="m">Meters (m)</option>
                    <option value="cm">Centimeters (cm)</option>
                    <option value="mm">Millimeters (mm)</option>
                    <option value="in">Inches (in)</option>
                    <option value="ft">Feet (ft)</option>
                    <option value="yd">Yards (yd)</option>
                  </optgroup>
                  <optgroup label="Area">
                    <option value="m2">Square Meters (m²)</option>
                    <option value="sq ft">Square Feet (sq ft)</option>
                  </optgroup>
                  <optgroup label="Count/Quantity">
                    <option value="pieces">Pieces (pcs)</option>
                    <option value="units">Units</option>
                    <option value="dozen">Dozen</option>
                    <option value="pack">Pack</option>
                    <option value="box">Box</option>
                    <option value="carton">Carton</option>
                    <option value="pallet">Pallet</option>
                    <option value="roll">Roll</option>
                    <option value="pair">Pair</option>
                    <option value="set">Set</option>
                  </optgroup>
                </select>
              </div>
              <div className="mt-5 sm:mt-6 flex space-x-3">
                <button type="button" onClick={() => { setShowEditModal(false); setSelectedMaterial(null); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button type="submit" className="flex-1 bg-blue-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-blue-700">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Outbound Modal */}
      {showOutboundModal && selectedMaterial && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-4 sm:p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-medium mb-4">Log Outbound / Usage</h2>
            <p className="text-sm text-gray-500 mb-4">
              Log raw materials that were used, expired, or damaged.
              <br/>
              Current Stock: <strong>{selectedMaterial.quantity} {selectedMaterial.unit}</strong>
            </p>
            <form onSubmit={handleOutboundStock} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Quantity to Deduct ({selectedMaterial.unit})</label>
                <input type="number" name="quantity" min="0.01" step="0.01" max={selectedMaterial.quantity} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Reason (e.g., Expired, Damaged, Manual Production)</label>
                <input type="text" name="reason" required placeholder="e.g., Expired batch" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
              </div>
              <div className="mt-5 sm:mt-6 flex space-x-3">
                <button type="button" onClick={() => { setShowOutboundModal(false); setSelectedMaterial(null); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button type="submit" className="flex-1 bg-orange-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-orange-700">Log Outbound</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteModal && materialToDelete && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-4 sm:p-6">
            <h2 className="text-lg font-medium text-gray-900 mb-4">Confirm Delete</h2>
            <p className="text-sm text-gray-500 mb-6">
              Are you sure you want to delete <strong>{materialToDelete.name}</strong>? This action cannot be undone.
            </p>
            <div className="flex space-x-3">
              <button type="button" onClick={() => { setShowDeleteModal(false); setMaterialToDelete(null); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
              <button type="button" onClick={handleDeleteMaterial} className="flex-1 bg-red-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-red-700">Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* Restock Modal */}
      {showRestockModal && selectedMaterial && (
        <RestockModal
          isOpen={showRestockModal}
          onClose={() => { setShowRestockModal(false); setSelectedMaterial(null); }}
          item={selectedMaterial}
          type="raw"
        />
      )}
    </div>
  );
}
