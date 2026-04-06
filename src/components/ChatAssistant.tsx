import React, { useState } from 'react';
import { MessageSquare, Send, Sparkles, Loader2, CheckCircle2 } from 'lucide-react';
import { askInventoryAssistant, getInventorySummary, executeRestock, executeUpdateRole, executeStartProduction } from '../services/aiService';
import { useAuth } from '../contexts/AuthContext';

export default function ChatAssistant() {
  const { currentUser } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<{role: 'user' | 'ai', text: string, isAction?: boolean}[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSend = async () => {
    if (!input.trim() || !currentUser) return;
    
    const userMessage = input;
    setMessages(prev => [...prev, { role: 'user', text: userMessage }]);
    setInput('');
    setLoading(true);
    
    try {
      const summary = await getInventorySummary();
      const result = await askInventoryAssistant(userMessage, summary, currentUser.uid);
      
      if (result.type === 'action') {
        setMessages(prev => [...prev, { role: 'ai', text: 'Executing requested actions...', isAction: true }]);
        
        for (const call of result.calls) {
          let actionResult = '';
          if (call.name === 'restock_item') {
            actionResult = await executeRestock(call.args, currentUser.uid);
          } else if (call.name === 'update_user_role') {
            actionResult = await executeUpdateRole(call.args, currentUser.uid);
          } else if (call.name === 'start_production') {
            actionResult = await executeStartProduction(call.args, currentUser.uid);
          }
          
          if (actionResult) {
            setMessages(prev => [...prev, { role: 'ai', text: actionResult, isAction: true }]);
          }
        }
      } else {
        setMessages(prev => [...prev, { role: 'ai', text: result.text || 'No response.' }]);
      }
    } catch (e) {
      console.error(e);
      setMessages(prev => [...prev, { role: 'ai', text: 'Error: Could not process request.' }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed bottom-6 right-6 z-50">
      <button 
        onClick={() => setIsOpen(!isOpen)}
        className="p-4 bg-gradient-to-r from-red-600 to-yellow-500 text-white rounded-full shadow-lg hover:shadow-xl transition-all flex items-center gap-2"
      >
        <MessageSquare className="h-6 w-6" />
        <span className="hidden md:inline font-medium">Command Center</span>
      </button>

      {isOpen && (
        <div className="absolute bottom-20 right-0 w-96 bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden flex flex-col h-[500px] max-h-[80vh]">
          <div className="p-4 bg-gray-900 text-white font-bold flex items-center justify-between">
            <div className="flex items-center">
              <Sparkles className="h-5 w-5 mr-2 text-yellow-400" />
              Smart Command Center
            </div>
            <button onClick={() => setIsOpen(false)} className="text-gray-400 hover:text-white">×</button>
          </div>
          
          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-50">
            {messages.length === 0 && (
              <div className="text-center py-10 text-gray-400">
                <Sparkles className="h-10 w-10 mx-auto mb-2 opacity-20" />
                <p className="text-sm">Type a command like:<br/>"Restock 50kg of Sugar"<br/>or "Show me inventory alerts"</p>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] p-3 rounded-2xl text-sm shadow-sm ${
                  m.role === 'user' 
                    ? 'bg-red-600 text-white rounded-tr-none' 
                    : m.isAction 
                      ? 'bg-green-50 border border-green-100 text-green-800 rounded-tl-none flex items-center gap-2'
                      : 'bg-white border border-gray-100 text-gray-800 rounded-tl-none'
                }`}>
                  {m.isAction && <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />}
                  {m.text}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="bg-white border border-gray-100 p-3 rounded-2xl rounded-tl-none shadow-sm flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-red-600" />
                  <span className="text-xs text-gray-500 font-medium">Processing...</span>
                </div>
              </div>
            )}
          </div>

          <div className="p-4 bg-white border-t border-gray-100 flex gap-2">
            <input 
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && handleSend()}
              className="flex-1 border border-gray-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
              placeholder="Command the AI..."
            />
            <button 
              onClick={handleSend} 
              disabled={loading}
              className="p-2 bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
            >
              <Send className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
