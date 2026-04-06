import React, { useState, useEffect, useContext } from 'react';
import { collection, onSnapshot, doc, setDoc, deleteDoc, updateDoc, getDoc } from 'firebase/firestore';
import { createUserWithEmailAndPassword, sendPasswordResetEmail } from 'firebase/auth';
import { db, auth } from '../firebase';
import { Trash2, UserPlus, KeyRound, UserCheck, UserX } from 'lucide-react';
import { AuthContext } from '../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';

export default function UserManagement() {
  const { currentUser } = useContext(AuthContext);
  const navigate = useNavigate();
  const [users, setUsers] = useState<any[]>([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('staff');

  useEffect(() => {
    let unsubscribe: (() => void) | null = null;

    const checkAuthAndSubscribe = async () => {
      if (!currentUser) return;
      const userDoc = await getDoc(doc(db, 'users', currentUser.uid));
      const role = userDoc.data()?.role;
      if (role !== 'admin') {
        navigate('/');
        return;
      }

      unsubscribe = onSnapshot(collection(db, 'users'), (snapshot) => {
        setUsers(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      }, (error) => {
        console.error('Error in users collection snapshot listener:', error);
      });
    };

    checkAuthAndSubscribe();

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [currentUser, navigate]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      await setDoc(doc(db, 'users', userCredential.user.uid), {
        email,
        role,
        active: true
      });
      setShowAddModal(false);
      setEmail('');
      setPassword('');
    } catch (error: any) {
      console.error('Error creating user:', error);
      if (error.code === 'auth/email-already-in-use') {
        alert('This email is already registered in Authentication. Please use a different email or contact an administrator to manage existing accounts.');
      } else {
        alert('Error creating user: ' + error.message);
      }
    }
  };

  const handleUpdateRole = async (userId: string, newRole: string) => {
    try {
      await updateDoc(doc(db, 'users', userId), { role: newRole });
    } catch (error) {
      console.error('Error updating role:', error);
      alert('Error updating role');
    }
  };

  const handleToggleActive = async (userId: string, currentStatus: boolean) => {
    if (userId === auth.currentUser?.uid) {
      alert('Cannot deactivate your own account.');
      return;
    }
    try {
      await updateDoc(doc(db, 'users', userId), { active: !currentStatus });
    } catch (error) {
      console.error('Error toggling active status:', error);
      alert('Error toggling active status');
    }
  };

  const handleSendPasswordReset = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email);
      alert('Password reset email sent to ' + email);
    } catch (error) {
      console.error('Error sending password reset email:', error);
      alert('Error sending password reset email');
    }
  };

  const handleDeleteUser = async (userId: string) => {
    if (confirm('Are you sure you want to delete this user?')) {
      try {
        await deleteDoc(doc(db, 'users', userId));
        alert('User document deleted. Note: User account still exists in Firebase Auth.');
      } catch (error) {
        console.error('Error deleting user:', error);
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-gray-900">User Management</h1>
        <button
          onClick={() => setShowAddModal(true)}
          className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700"
        >
          <UserPlus className="w-4 h-4 mr-2" />
          Add User
        </button>
      </div>

      <div className="bg-white shadow rounded-lg overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">User</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider hidden sm:table-cell">Role</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider hidden md:table-cell">Status</th>
              <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {users.map(user => (
              <tr key={user.id} className="hover:bg-gray-50 transition-colors">
                <td className="px-6 py-4 whitespace-nowrap">
                  <div className="text-sm font-medium text-gray-900 truncate max-w-[150px] sm:max-w-none">{user.email}</div>
                  <div className="sm:hidden mt-1">
                    <select 
                      value={user.role} 
                      onChange={(e) => handleUpdateRole(user.id, e.target.value)} 
                      className="text-xs border rounded p-1 bg-gray-50"
                    >
                      <option value="staff">Staff</option>
                      <option value="Inventory Manager">Inventory Manager</option>
                      <option value="Production Lead">Production Lead</option>
                      <option value="Shipper">Shipper</option>
                      <option value="COO">COO</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>
                  <div className="md:hidden mt-2">
                    <button onClick={() => handleToggleActive(user.id, user.active)} className={`flex items-center text-xs ${user.active ? 'text-green-600' : 'text-red-600'}`}>
                      {user.active ? <UserCheck className="w-3.5 h-3.5 mr-1" /> : <UserX className="w-3.5 h-3.5 mr-1" />}
                      {user.active ? 'Active' : 'Inactive'}
                    </button>
                  </div>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 hidden sm:table-cell">
                  <select value={user.role} onChange={(e) => handleUpdateRole(user.id, e.target.value)} className="border rounded p-1 text-sm">
                    <option value="staff">Staff</option>
                    <option value="Inventory Manager">Inventory Manager</option>
                    <option value="Production Lead">Production Lead</option>
                    <option value="Shipper">Shipper</option>
                    <option value="COO">COO</option>
                    <option value="admin">Admin</option>
                  </select>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 hidden md:table-cell">
                  <button onClick={() => handleToggleActive(user.id, user.active)} className={`flex items-center ${user.active ? 'text-green-600' : 'text-red-600'} hover:opacity-80 transition-opacity`}>
                    {user.active ? <UserCheck className="w-5 h-5 mr-1" /> : <UserX className="w-5 h-5 mr-1" />}
                    {user.active ? 'Active' : 'Inactive'}
                  </button>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                  <div className="flex items-center justify-end space-x-2">
                    <button onClick={() => handleSendPasswordReset(user.email)} className="text-blue-600 hover:text-blue-900 p-2 rounded-full hover:bg-blue-50 transition-colors" title="Reset Password">
                      <KeyRound className="w-5 h-5" />
                    </button>
                    <button onClick={() => handleDeleteUser(user.id)} className="text-red-600 hover:text-red-900 p-2 rounded-full hover:bg-red-50 transition-colors" title="Delete User">
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showAddModal && (
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-6">
            <h2 className="text-lg font-medium mb-4">Add User</h2>
            <form onSubmit={handleCreateUser} className="space-y-4">
              <input type="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} required className="w-full border rounded p-2" />
              <input type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} required className="w-full border rounded p-2" />
              <select value={role} onChange={e => setRole(e.target.value)} className="w-full border rounded p-2">
                <option value="staff">Staff</option>
                <option value="Inventory Manager">Inventory Manager</option>
                <option value="Production Lead">Production Lead</option>
                <option value="Shipper">Shipper</option>
                <option value="COO">COO</option>
                <option value="admin">Admin</option>
              </select>
              <div className="flex space-x-3">
                <button type="button" onClick={() => setShowAddModal(false)} className="flex-1 bg-gray-200 py-2 rounded">Cancel</button>
                <button type="submit" className="flex-1 bg-blue-600 text-white py-2 rounded">Create</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
