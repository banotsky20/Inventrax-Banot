import React, { useState } from 'react';
import { MessageSquare, Send, Sparkles } from 'lucide-react';
import { askInventoryAssistant, getInventorySummary } from '../services/aiService';

export default function ChatAssistant() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<{role: 'user' | 'ai', text: string}[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSend = async () => {
    if (!input.trim()) return;
    
    setMessages(prev => [...prev, { role: 'user', text: input }]);
    setInput('');
    setLoading(true);
    
    try {
      const summary = await getInventorySummary();
      const response = await askInventoryAssistant(input, summary);
      setMessages(prev => [...prev, { role: 'ai', text: response || 'No response.' }]);
    } catch (e) {
      setMessages(prev => [...prev, { role: 'ai', text: 'Error: Could not get response.' }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed bottom-6 right-6 z-50">
      <button 
        onClick={() => setIsOpen(!isOpen)}
        className="p-4 bg-gradient-to-r from-red-600 to-yellow-500 text-white rounded-full shadow-lg hover:shadow-xl transition-all"
      >
        <MessageSquare className="h-6 w-6" />
      </button>

      {isOpen && (
        <div className="absolute bottom-20 right-0 w-80 bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden flex flex-col h-96">
          <div className="p-4 bg-gray-900 text-white font-bold flex items-center">
            <Sparkles className="h-5 w-5 mr-2 text-yellow-400" />
            Inventrax
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.map((m, i) => (
              <div key={i} className={`p-3 rounded-xl text-sm ${m.role === 'user' ? 'bg-gray-100 ml-auto' : 'bg-red-50'}`}>
                {m.text}
              </div>
            ))}
            {loading && <div className="text-xs text-gray-400">Thinking...</div>}
          </div>
          <div className="p-4 border-t border-gray-100 flex gap-2">
            <input 
              value={input}
              onChange={(e) => setInput(e.target.value)}
              className="flex-1 border border-gray-200 rounded-xl p-2 text-sm"
              placeholder="Ask about inventory..."
            />
            <button onClick={handleSend} className="p-2 bg-red-600 text-white rounded-xl">
              <Send className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
