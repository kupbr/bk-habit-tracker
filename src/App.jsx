import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient'; // Vergiss nicht, diese Datei anzulegen!

// --- HILFSFUNKTIONEN ---
const getLocalDateString = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getTwoWeekBlock = () => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const dayOfWeek = today.getDay() || 7; 
  const startDate = new Date(today);
  startDate.setDate(today.getDate() - (dayOfWeek - 1));

  const dates = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(startDate);
    d.setDate(startDate.getDate() + i);
    const isoDate = getLocalDateString(d); 
    const formatter = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
    dates.push({ iso: isoDate, display: formatter.format(d) });
  }
  
  return { startDateIso: getLocalDateString(startDate), dates };
};

const getTaskConfig = (task, blockStartDate) => {
  const d = new Date(blockStartDate);
  const currentMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const currentYear = `${d.getFullYear()}`;

  switch (task.type) {
    case 'daily': return { cells: 14, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
    case 'weekly': return { cells: task.count * 2, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
    case 'monthly': return { cells: task.count, label: 'Dieser Monat', keyPrefix: `${task.id}-month-${currentMonth}` };
    case 'yearly': return { cells: task.count, label: 'Dieses Jahr', keyPrefix: `${task.id}-year-${currentYear}` };
    default: return { cells: 14, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
  }
};

// --- HAUPT-KOMPONENTE ---
export default function HabitTracker() {
  // 1. Auth & Lade-States
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  // 2. Daten-States
  const [block, setBlock] = useState(getTwoWeekBlock());
  const [rooms, setRooms] = useState([]);
  const [cellStatus, setCellStatus] = useState({});
  const [log, setLog] = useState([]);

  // 3. Formular-States
  const [newRoomName, setNewRoomName] = useState('Küche');
  const [newTaskName, setNewTaskName] = useState('');
  const [intervalType, setIntervalType] = useState('daily');
  const [intervalCount, setIntervalCount] = useState(1);

  // --- DATENBANK & AUTH LOGIK ---
  
  useEffect(() => {
    // Check initial session
    supabase.auth.getSession().then(({ data: { session } }) => setSession(session));
    // Listen for login/logout
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => setSession(session));
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session) fetchData();
  }, [session, block.startDateIso]);

  // Aktualisiert das Datumsfenster regelmäßig
  useEffect(() => {
    const interval = setInterval(() => setBlock(getTwoWeekBlock()), 1000 * 60 * 60); 
    return () => clearInterval(interval);
  }, []);

  const fetchData = async () => {
    setLoading(true);
    // Lade Räume mit ihren Tasks (Supabase verknüpft das automatisch durch den Foreign Key)
    const { data: roomsData } = await supabase.from('rooms').select('*, tasks(*)').eq('user_id', session.user.id);
    
    // Lade die Logs
    const { data: logsData } = await supabase.from('logs').select('*, tasks(name)');

    setRooms(roomsData || []);

    // Rekonstruiere cellStatus aus der Datenbank
    const newCellStatus = {};
    if (logsData) {
      logsData.forEach(l => { newCellStatus[l.period_key] = l.status; });
    }
    setCellStatus(newCellStatus);

    // Rekonstruiere das sichtbare Logbuch
    if (logsData) {
      const formattedLogs = logsData.map(l => ({
        id: l.id,
        taskId: l.task_id,
        taskName: l.tasks?.name || 'Gelöschte Aufgabe',
        periodKey: l.period_key,
        timestamp: new Date(l.created_at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
      })).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)); // Neueste oben
      setLog(formattedLogs);
    }
    
    setLoading(false);
  };

  const handleAddTask = async (e) => {
    e.preventDefault();
    if (!newTaskName.trim() || !newRoomName.trim()) return;

    // Suche existierenden Raum oder lege neuen an
    let roomId;
    const existingRoom = rooms.find(r => r.name.toLowerCase() === newRoomName.toLowerCase());

    if (existingRoom) {
      roomId = existingRoom.id;
    } else {
      const { data: newRoom } = await supabase
        .from('rooms')
        .insert([{ name: newRoomName, user_id: session.user.id }])
        .select().single();
      if (newRoom) roomId = newRoom.id;
    }

    if (roomId) {
      await supabase.from('tasks').insert([{
        room_id: roomId,
        name: newTaskName,
        type: intervalType,
        count: intervalType === 'daily' ? 1 : intervalCount
      }]);
      setNewTaskName('');
      fetchData(); // Lädt die frischen Daten aus der Cloud
    }
  };

  const handleDeleteTask = async (taskId) => {
    if (!window.confirm("Möchtest du diese Aufgabe wirklich löschen?")) return;
    await supabase.from('tasks').delete().eq('id', taskId);
    fetchData();
  };

  const handleCellClick = async (task, cell) => {
    let nextState = 'open';

    if (cell.effectiveStatus === 'missed' && cell.rawStatus === 'open') {
      nextState = 'done';
    } else {
      if (cell.rawStatus === 'open') nextState = 'done';
      else if (cell.rawStatus === 'done') nextState = 'missed';
      else nextState = 'open';
    }

    // Optimistisches UI-Update (damit es sich sofort schnell anfühlt, während die DB lädt)
    setCellStatus(prev => ({ ...prev, [cell.key]: nextState }));

    if (nextState === 'open') {
      // Löschen
      await supabase.from('logs').delete().match({ task_id: task.id, period_key: cell.key });
    } else {
      // Einfügen oder Aktualisieren (Upsert)
      await supabase.from('logs').upsert({
        task_id: task.id,
        period_key: cell.key,
        status: nextState
      }, { onConflict: 'task_id, period_key' }); 
    }
    fetchData(); // Gleicht UI nochmal final mit der DB ab
  };

  // --- RENDERING & UI-LOGIK ---

  const getRowData = (task, config, blockDates) => {
    const todayIso = getLocalDateString(new Date());
    let missCount = 0;
    const cells = [];

    for (let i = 0; i < config.cells; i++) {
      const key = `${config.keyPrefix}-idx-${i}`;
      let rawStatus = cellStatus[key] || 'open';
      let effectiveStatus = rawStatus;

      if (task.type === 'daily' && blockDates[i]) {
        const cellDate = blockDates[i].iso;
        if (cellDate < todayIso && rawStatus !== 'done') {
          effectiveStatus = 'missed';
        }
      }

      let cascadeLevel = 0;
      if (effectiveStatus === 'done') {
        missCount = 0;
      } else if (effectiveStatus === 'missed' || (effectiveStatus === 'open' && missCount > 0)) {
        missCount++;
        cascadeLevel = missCount;
      } else {
        missCount = 0;
      }

      cells.push({ index: i, key, rawStatus, effectiveStatus, cascadeLevel });
    }
    return cells;
  };

  const getCellColor = (cell) => {
    if (cell.effectiveStatus === 'done') return 'bg-green-500 hover:bg-green-600';
    if (cell.effectiveStatus === 'missed' || cell.cascadeLevel > 0) {
      if (cell.cascadeLevel === 1) return 'bg-yellow-400 hover:bg-yellow-500';
      return 'bg-red-500 hover:bg-red-600';
    }
    return 'bg-white hover:bg-gray-100 text-gray-400';
  };

  const getIntervalText = (task) => {
    if (task.type === 'daily') return 'Täglich';
    const typeNames = { weekly: 'Woche', monthly: 'Monat', yearly: 'Jahr' };
    return `${task.count}x pro ${typeNames[task.type]}`;
  };

  // --- ZEIGE LOGIN-SCREEN WENN NICHT EINGELOGGT ---
  if (!session) return <AuthScreen />;
  if (loading && rooms.length === 0) return <div className="p-8 text-center text-gray-500">Lade Daten aus der Cloud...</div>;

  return (
    <div className="p-8 max-w-6xl mx-auto font-sans">
      <div className="flex justify-between items-center mb-8">
        <h1 className="text-3xl font-bold text-gray-800">Cloud Tracker</h1>
        <div className="flex gap-4 items-center">
          <span className="text-sm text-gray-500">{session.user.email}</span>
          <button 
            onClick={() => supabase.auth.signOut()} 
            className="bg-gray-200 text-gray-700 px-3 py-1 rounded text-sm hover:bg-gray-300"
          >
            Ausloggen
          </button>
        </div>
      </div>

      <form onSubmit={handleAddTask} className="mb-8 p-5 bg-white border border-gray-200 rounded-lg shadow-sm flex flex-wrap gap-4 items-end">
        <div className="flex-1 min-w-[150px]">
          <label className="block text-sm font-medium text-gray-700 mb-1">Raum</label>
          <input 
            type="text" 
            value={newRoomName} 
            onChange={(e) => setNewRoomName(e.target.value)}
            className="w-full border border-gray-300 rounded-md p-2"
          />
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="block text-sm font-medium text-gray-700 mb-1">Aufgabe</label>
          <input 
            type="text" 
            value={newTaskName} 
            onChange={(e) => setNewTaskName(e.target.value)}
            className="w-full border border-gray-300 rounded-md p-2"
          />
        </div>
        
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Intervall</label>
          <div className="flex gap-2">
            {intervalType !== 'daily' && (
              <input 
                type="number" min="1" max="365"
                value={intervalCount} 
                onChange={(e) => setIntervalCount(Number(e.target.value))}
                className="w-16 border border-gray-300 rounded-md p-2 text-center"
              />
            )}
            <select 
              value={intervalType} 
              onChange={(e) => { setIntervalType(e.target.value); if (e.target.value === 'daily') setIntervalCount(1); }}
              className="border border-gray-300 rounded-md p-2 bg-white"
            >
              <option value="daily">Täglich</option>
              <option value="weekly">n-mal pro Woche</option>
              <option value="monthly">n-mal pro Monat</option>
              <option value="yearly">n-mal pro Jahr</option>
            </select>
          </div>
        </div>

        <button type="submit" className="bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 h-[42px]">
          Hinzufügen
        </button>
      </form>

      <div className="flex mb-2 pr-4">
        <div className="w-1/4"></div>
        <div className="w-3/4 flex gap-1">
          {block.dates.map((d) => (
            <div key={d.iso} className="flex-1 text-center">
              <div className="text-xs font-bold text-gray-500">{d.display.split(' ')[0]}</div>
              <div className="text-[10px] text-gray-400">{d.display.split(' ')[1]}</div>
            </div>
          ))}
        </div>
      </div>

      {rooms.map(roomData => (
        <div key={roomData.id} className="mb-8 bg-white border border-gray-200 rounded-lg overflow-hidden shadow-sm">
          <div className="bg-gray-800 text-white p-3 font-semibold text-lg">
            {roomData.name}
          </div>
          
          <div className="p-5">
            {roomData.tasks && roomData.tasks.map(task => {
              const config = getTaskConfig(task, block.startDateIso);
              const rowCells = getRowData(task, config, block.dates);

              return (
                <div key={task.id} className="flex items-center mb-3 last:mb-0 border-b border-gray-100 pb-3 last:border-0 last:pb-0 group">
                  <div className="w-1/4 pr-4 flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="font-medium text-gray-700">{task.name}</span>
                      <span className="text-[10px] text-gray-400 uppercase font-bold text-blue-500">
                        {getIntervalText(task)}
                      </span>
                    </div>
                    <button
                      onClick={() => handleDeleteTask(task.id)}
                      className="text-red-300 hover:text-red-600 opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-red-50"
                      title="Aufgabe löschen"
                    >✕</button>
                  </div>
                  
                  <div className="w-3/4 flex gap-1">
                    {rowCells.map((cell) => (
                      <button
                        key={cell.index}
                        onClick={() => handleCellClick(task, cell)}
                        className={`
                          flex-1 h-10 rounded-md transition-all duration-200 shadow-sm border border-gray-300
                          flex items-center justify-center text-xs font-medium
                          ${getCellColor(cell)}
                        `}
                      >
                        {(task.type === 'monthly' || task.type === 'yearly') && cell.rawStatus !== 'done' && (
                           <span>{cell.index + 1}. Mal ({config.label})</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div className="mt-12 bg-white border border-gray-200 rounded-lg p-5 shadow-sm">
        <h2 className="text-xl font-bold mb-4 text-gray-800">Aktivitäten-Log</h2>
        {log.length === 0 ? (
          <p className="text-gray-500 italic">Noch keine Aufgaben erledigt.</p>
        ) : (
          <ul className="max-h-60 overflow-y-auto space-y-2">
            {log.map(entry => (
              <li key={entry.id} className="text-sm border-b border-gray-100 pb-2 flex justify-between">
                <span><span className="text-green-600 font-bold">✓</span> {entry.taskName}</span>
                <span className="text-gray-400 text-xs">Erledigt am {entry.timestamp}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// --- EINFACHER LOGIN-SCREEN ---
function AuthScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleLogin = async (type) => {
    setLoading(true);
    const { error } = type === 'login' 
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });
      
    if (error) alert(error.message);
    else if (type === 'signup') alert("Registrierung erfolgreich! Bitte prüfe deine E-Mails (falls in Supabase aktiviert) oder logge dich direkt ein.");
    setLoading(false);
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100 font-sans">
      <div className="p-8 bg-white shadow-xl rounded-lg w-full max-w-sm">
        <h2 className="text-3xl font-bold mb-8 text-center text-gray-800">Habit Tracker</h2>
        <input 
          type="email" 
          placeholder="E-Mail" 
          className="w-full p-3 mb-4 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500" 
          onChange={e => setEmail(e.target.value)} 
        />
        <input 
          type="password" 
          placeholder="Passwort" 
          className="w-full p-3 mb-8 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500" 
          onChange={e => setPassword(e.target.value)} 
        />
        <div className="flex flex-col gap-3">
          <button 
            onClick={() => handleLogin('login')} 
            disabled={loading}
            className="w-full bg-blue-600 text-white p-3 rounded font-medium hover:bg-blue-700 transition-colors"
          >
            {loading ? 'Lädt...' : 'Login'}
          </button>
          <button 
            onClick={() => handleLogin('signup')} 
            disabled={loading}
            className="w-full bg-white text-blue-600 border border-blue-600 p-3 rounded font-medium hover:bg-blue-50 transition-colors"
          >
            Registrieren
          </button>
        </div>
      </div>
    </div>
  );
}