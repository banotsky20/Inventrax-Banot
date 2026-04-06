import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, addDoc, doc, updateDoc, deleteDoc, serverTimestamp, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { Plus, Search, Edit2, Trash2, PackagePlus, Package, X, History, Boxes } from 'lucide-react';
import { logAudit } from '../utils/audit';
import RestockModal from '../components/RestockModal';

export default function FinishedProducts() {
  const [products, setProducts] = useState<any[]>([]);
  const [rawMaterials, setRawMaterials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showRestockModal, setShowRestockModal] = useState(false);
  const [showBatchesModal, setShowBatchesModal] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<any>(null);
  const [productionLogs, setProductionLogs] = useState<any[]>([]);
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

  // BOM state for new product
  const [bomItems, setBomItems] = useState<{raw_id: string, qty: number}[]>([]);

  useEffect(() => {
    const unsubProducts = onSnapshot(collection(db, 'finished_products'), (snapshot) => {
      const data = snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() as any) }));
      data.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      setProducts(data);
      setLoading(false);
    }, (error) => {
      console.error('Error in finished_products snapshot listener:', error);
      setLoading(false);
    });

    const unsubRaw = onSnapshot(collection(db, 'raw_materials'), (snapshot) => {
      setRawMaterials(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => {
      console.error('Error in raw_materials snapshot listener:', error);
    });

    const unsubLogs = onSnapshot(collection(db, 'production_logs'), (snapshot) => {
      setProductionLogs(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => {
      console.error('Error in production_logs snapshot listener:', error);
    });

    return () => {
      unsubProducts();
      unsubRaw();
      unsubLogs();
    };
  }, []);

  const handleAddProduct = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    
    try {
      const docRef = await addDoc(collection(db, 'finished_products'), {
        name: formData.get('name'),
        category: formData.get('category'),
        sku: formData.get('sku') || `FP-${(formData.get('name') as string).substring(0, 3).toUpperCase()}`,
        quantity: 0, // Initial stock is 0, produced via Production module
        unit: formData.get('unit'),
        bom: bomItems,
        batches: [], // Initialize empty batches array
        next_sku_sequence: 1,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp()
      });
      
      await logAudit('CREATE', 'FINISHED_PRODUCT', docRef.id, formData.get('name') as string, `Created finished product with ${bomItems.length} BOM items`, currentUser?.uid || 'unknown');
      
      setShowAddModal(false);
      setBomItems([]);
    } catch (error) {
      console.error("Error adding product: ", error);
    }
  };

  const handleEditProduct = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedProduct) return;
    
    const formData = new FormData(e.currentTarget);
    const newName = formData.get('name') as string;
    const newCategory = formData.get('category') as string;
    const newUnit = formData.get('unit') as string;
    
    try {
      const productRef = doc(db, 'finished_products', selectedProduct.id);
      const skuValue = (formData.get('sku') as string) || selectedProduct.sku || '';
      
      await updateDoc(productRef, {
        name: newName,
        category: newCategory,
        sku: skuValue,
        unit: newUnit,
        bom: bomItems,
        updated_at: serverTimestamp()
      });
      
      await logAudit('UPDATE', 'FINISHED_PRODUCT', selectedProduct.id, newName, `Updated finished product and BOM`, currentUser?.uid || 'unknown');
      
      setShowEditModal(false);
      setSelectedProduct(null);
      setBomItems([]);
    } catch (error) {
      console.error("Error updating product: ", error);
    }
  };

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [productToDelete, setProductToDelete] = useState<any>(null);

  const confirmDelete = (product: any) => {
    setProductToDelete(product);
    setShowDeleteModal(true);
  };

  const handleDeleteProduct = async () => {
    if (!productToDelete) return;
    
    try {
      await deleteDoc(doc(db, 'finished_products', productToDelete.id));
      await logAudit('DELETE', 'FINISHED_PRODUCT', productToDelete.id, productToDelete.name, `Deleted finished product`, currentUser?.uid || 'unknown');
      setShowDeleteModal(false);
      setProductToDelete(null);
    } catch (error) {
      console.error("Error deleting product: ", error);
    }
  };

  const addBomItem = () => {
    if (rawMaterials.length > 0) {
      setBomItems([...bomItems, { raw_id: rawMaterials[0].id, qty: 1 }]);
    }
  };

  const updateBomItem = (index: number, field: 'raw_id' | 'qty', value: any) => {
    const newBom = [...bomItems];
    newBom[index] = { ...newBom[index], [field]: value };
    setBomItems(newBom);
  };

  const removeBomItem = (index: number) => {
    setBomItems(bomItems.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Finished Products</h1>
          <p className="text-sm text-gray-500">Manage your products and Bill of Materials (BOM)</p>
        </div>
        <button
          onClick={() => setShowAddModal(true)}
          className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
        >
          <Plus className="w-4 h-4 mr-2" />
          Add Product
        </button>
      </div>

      <div className="bg-white shadow rounded-lg overflow-hidden">
        <div className="p-4 border-b border-gray-200 flex items-center justify-between">
          <div className="relative w-64">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-5 w-5 text-gray-400" />
            </div>
            <input
              type="text"
              placeholder="Search products..."
              className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-md leading-5 bg-white placeholder-gray-500 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
            />
          </div>
        </div>
        
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Product / SKU</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider hidden sm:table-cell">Category</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Stock</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider hidden md:table-cell">BOM Items</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {loading ? (
                <tr><td colSpan={5} className="px-6 py-4 text-center text-gray-500">Loading...</td></tr>
              ) : products.length === 0 ? (
                <tr><td colSpan={5} className="px-6 py-4 text-center text-gray-500">No finished products found.</td></tr>
              ) : (
                products.map((product) => (
                  <tr key={product.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                      <div className="font-bold">{product.name}</div>
                      <div className="text-xs text-gray-500 font-mono mt-0.5">{product.sku || 'No SKU'}</div>
                      <div className="sm:hidden mt-1 flex flex-wrap gap-1">
                        <span className="px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-600 text-[10px]">
                          {product.category || 'N/A'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-600 text-[10px]">
                          {product.bom?.length || 0} BOM
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 hidden sm:table-cell">{product.category || 'N/A'}</td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 font-semibold">
                      <span className={product.quantity <= 5 ? 'text-red-600' : ''}>
                        {product.quantity} {product.unit}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-500 hidden md:table-cell">
                      {product.bom?.length || 0} materials
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <div className="flex items-center justify-end space-x-1 sm:space-x-3">
                        <button
                          onClick={() => {
                            setSelectedProduct(product);
                            setShowBatchesModal(true);
                          }}
                          className="text-blue-600 hover:text-blue-900 p-2 rounded-full hover:bg-blue-50 transition-colors"
                          title="View Batches"
                        >
                          <Package className="w-5 h-5" />
                        </button>
                        <button
                          onClick={() => {
                            setSelectedProduct(product);
                            setShowRestockModal(true);
                          }}
                          className="text-green-600 hover:text-green-900 p-2 rounded-full hover:bg-green-50 transition-colors"
                          title="Restock"
                        >
                          <PackagePlus className="w-5 h-5" />
                        </button>
                        <button
                          onClick={() => {
                            setSelectedProduct(product);
                            setBomItems(product.bom || []);
                            setShowEditModal(true);
                          }}
                          className="text-gray-600 hover:text-gray-900 p-2 rounded-full hover:bg-gray-50 transition-colors"
                          title="Edit"
                        >
                          <Edit2 className="w-5 h-5" />
                        </button>
                        {userRole === 'admin' && (
                          <button
                            onClick={() => confirmDelete(product)}
                            className="text-red-600 hover:text-red-900 p-2 rounded-full hover:bg-red-50 transition-colors"
                            title="Delete"
                          >
                            <Trash2 className="w-5 h-5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Product Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-2xl w-full p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-medium mb-4">Add Finished Product</h2>
            <form onSubmit={handleAddProduct} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700">Name</label>
                  <input type="text" name="name" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700">Category</label>
                  <select name="category" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm">
                    <option value="">Select a category</option>
                    <option value="Electronics & Gadgets">Electronics & Gadgets</option>
                    <option value="Apparel & Clothing">Apparel & Clothing</option>
                    <option value="Food & Beverages">Food & Beverages</option>
                    <option value="Furniture & Home Decor">Furniture & Home Decor</option>
                    <option value="Automotive Parts">Automotive Parts</option>
                    <option value="Health & Beauty">Health & Beauty</option>
                    <option value="Toys & Games">Toys & Games</option>
                    <option value="Industrial Machinery">Industrial Machinery</option>
                    <option value="Medical Devices">Medical Devices</option>
                    <option value="Sporting Goods">Sporting Goods</option>
                    <option value="Books & Media">Books & Media</option>
                    <option value="Office Supplies">Office Supplies</option>
                    <option value="Packaging Products">Packaging Products</option>
                    <option value="Software & Digital Goods">Software & Digital Goods</option>
                    <option value="Construction Materials">Construction Materials</option>
                    <option value="Miscellaneous">Miscellaneous</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700">Base SKU (Optional)</label>
                  <input type="text" name="sku" placeholder="Leave blank for auto-generate" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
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
                <div className="flex justify-between items-center mb-2">
                  <label className="block text-sm font-medium text-gray-700">Bill of Materials (BOM)</label>
                  <button type="button" onClick={addBomItem} className="text-sm text-blue-600 hover:text-blue-800">
                    + Add Material
                  </button>
                </div>
                
                {bomItems.length === 0 ? (
                  <p className="text-sm text-gray-500 italic">No materials added to BOM yet.</p>
                ) : (
                  <div className="space-y-3">
                    {bomItems.map((item, index) => (
                      <div key={index} className="flex items-center space-x-3">
                        <select
                          value={item.raw_id}
                          onChange={(e) => updateBomItem(index, 'raw_id', e.target.value)}
                          className="flex-1 border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                        >
                          {rawMaterials.map(rm => (
                            <option key={rm.id} value={rm.id}>{rm.name} ({rm.unit})</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={item.qty}
                          onChange={(e) => updateBomItem(index, 'qty', Number(e.target.value))}
                          className="w-24 border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                          placeholder="Qty"
                        />
                        <button type="button" onClick={() => removeBomItem(index)} className="text-red-500 hover:text-red-700">
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-5 sm:mt-6 flex space-x-3">
                <button type="button" onClick={() => setShowAddModal(false)} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button type="submit" className="flex-1 bg-blue-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-blue-700">Save Product</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Edit Product Modal */}
      {showEditModal && selectedProduct && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-2xl w-full p-4 sm:p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-medium mb-4">Edit Finished Product</h2>
            <form onSubmit={handleEditProduct} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700">Name</label>
                  <input type="text" name="name" defaultValue={selectedProduct.name} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700">Category</label>
                  <select name="category" defaultValue={selectedProduct.category} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm">
                    <option value="">Select a category</option>
                    <option value="Electronics & Gadgets">Electronics & Gadgets</option>
                    <option value="Apparel & Clothing">Apparel & Clothing</option>
                    <option value="Food & Beverages">Food & Beverages</option>
                    <option value="Furniture & Home Decor">Furniture & Home Decor</option>
                    <option value="Automotive Parts">Automotive Parts</option>
                    <option value="Health & Beauty">Health & Beauty</option>
                    <option value="Toys & Games">Toys & Games</option>
                    <option value="Industrial Machinery">Industrial Machinery</option>
                    <option value="Medical Devices">Medical Devices</option>
                    <option value="Sporting Goods">Sporting Goods</option>
                    <option value="Books & Media">Books & Media</option>
                    <option value="Office Supplies">Office Supplies</option>
                    <option value="Packaging Products">Packaging Products</option>
                    <option value="Software & Digital Goods">Software & Digital Goods</option>
                    <option value="Construction Materials">Construction Materials</option>
                    <option value="Miscellaneous">Miscellaneous</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700">Base SKU</label>
                  <input type="text" name="sku" defaultValue={selectedProduct.sku} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700">Unit</label>
                  <select name="unit" defaultValue={selectedProduct.unit} required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm">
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
                <div className="flex justify-between items-center mb-2">
                  <label className="block text-sm font-medium text-gray-700">Bill of Materials (BOM)</label>
                  <button type="button" onClick={addBomItem} className="text-sm text-blue-600 hover:text-blue-500">
                    + Add Material
                  </button>
                </div>
                {bomItems.length === 0 ? (
                  <p className="text-sm text-gray-500 italic">No materials added to BOM yet.</p>
                ) : (
                  <div className="space-y-3">
                    {bomItems.map((item, index) => (
                      <div key={index} className="flex items-center space-x-2">
                        <select
                          value={item.raw_id}
                          onChange={(e) => updateBomItem(index, 'raw_id', e.target.value)}
                          className="flex-1 border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                        >
                          {rawMaterials.map(rm => (
                            <option key={rm.id} value={rm.id}>{rm.name} ({rm.unit})</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={item.qty}
                          onChange={(e) => updateBomItem(index, 'qty', Number(e.target.value))}
                          className="w-24 border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                        />
                        <button type="button" onClick={() => removeBomItem(index)} className="text-red-500 hover:text-red-700 px-2">
                          &times;
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-5 sm:mt-6 flex space-x-3">
                <button type="button" onClick={() => { setShowEditModal(false); setSelectedProduct(null); setBomItems([]); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button type="submit" className="flex-1 bg-blue-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-blue-700">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Delete Confirmation Modal */}
      {showDeleteModal && productToDelete && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-4 sm:p-6">
            <h2 className="text-lg font-medium text-gray-900 mb-4">Confirm Delete</h2>
            <p className="text-sm text-gray-500 mb-6">
              Are you sure you want to delete <strong>{productToDelete.name}</strong>? This action cannot be undone.
            </p>
            <div className="flex space-x-3">
              <button type="button" onClick={() => { setShowDeleteModal(false); setProductToDelete(null); }} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
              <button type="button" onClick={handleDeleteProduct} className="flex-1 bg-red-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-red-700">Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* Restock Modal */}
      {showRestockModal && selectedProduct && (
        <RestockModal
          isOpen={showRestockModal}
          onClose={() => { setShowRestockModal(false); setSelectedProduct(null); }}
          item={selectedProduct}
          type="finished"
        />
      )}

      {/* Batches Modal */}
      {showBatchesModal && selectedProduct && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-4xl w-full p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-gray-900 flex items-center">
                <Package className="w-6 h-6 mr-2 text-blue-600" />
                Batches for {selectedProduct.name}
              </h2>
              <button 
                onClick={() => { setShowBatchesModal(false); setSelectedProduct(null); }}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="space-y-6">
              {(selectedProduct.batches || []).length === 0 ? (
                <div className="text-center py-10 bg-gray-50 rounded-xl border-2 border-dashed border-gray-200">
                  <Package className="w-12 h-12 text-gray-300 mx-auto mb-2" />
                  <p className="text-gray-500">No batches found for this product.</p>
                </div>
              ) : (
                (selectedProduct.batches || []).slice().reverse().map((batch: any, idx: number) => {
                  const log = productionLogs.find(l => l.batch_sku === batch.sku && l.finished_product_id === selectedProduct.id);
                  
                  return (
                    <div key={idx} className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm hover:shadow-md transition-shadow">
                      <div className="bg-gray-50 px-4 py-3 border-b border-gray-200 flex flex-wrap justify-between items-center gap-4">
                        <div className="flex items-center space-x-4">
                          <span className="text-sm font-bold text-gray-900 bg-blue-100 text-blue-700 px-2 py-1 rounded">
                            SKU: {batch.sku}
                          </span>
                          <span className="text-xs text-gray-500 flex items-center">
                            <History className="w-3 h-3 mr-1" />
                            {new Date(batch.created_at).toLocaleDateString()}
                          </span>
                          {batch.expiration_date && (
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                              new Date(batch.expiration_date) < new Date() 
                                ? 'bg-red-100 text-red-700' 
                                : 'bg-green-100 text-green-700'
                            }`}>
                              Exp: {new Date(batch.expiration_date).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-bold text-gray-900">
                          Stock: {batch.quantity} / {batch.initial_quantity} {selectedProduct.unit}
                        </div>
                      </div>

                      <div className="p-4">
                        <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3 flex items-center">
                          <Boxes className="w-3 h-3 mr-1" />
                          Raw Material Traceability
                        </h4>
                        
                        {log ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {(log.raw_materials_used || []).map((rm: any, rmIdx: number) => {
                              const material = rawMaterials.find(m => m.id === rm.raw_id);
                              return (
                                <div key={rmIdx} className="bg-gray-50 rounded-lg p-3 border border-gray-100">
                                  <div className="flex justify-between items-start mb-2">
                                    <span className="text-sm font-bold text-gray-800">{material?.name || 'Unknown Material'}</span>
                                    <span className="text-xs font-medium text-gray-500">{rm.qty} {material?.unit}</span>
                                  </div>
                                  <div className="space-y-1">
                                    {(rm.batches || []).map((b: any, bIdx: number) => (
                                      <div key={bIdx} className="flex justify-between text-[10px] text-gray-500 bg-white px-2 py-1 rounded border border-gray-100">
                                        <span className="font-mono">Batch: {b.sku}</span>
                                        <span>Qty: {b.qty}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-gray-400 italic">No production log found for this batch (likely manual restock).</p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="mt-8 flex justify-end">
              <button 
                type="button" 
                onClick={() => { setShowBatchesModal(false); setSelectedProduct(null); }} 
                className="px-6 py-2 bg-gray-100 text-gray-700 font-bold rounded-xl hover:bg-gray-200 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
