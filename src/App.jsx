import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient'; 

// --- HILFSFUNKTIONEN ---
const getLocalDateString = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// NEU: Nimmt jetzt einen "offsetWeeks" Parameter an, um in der Zeit zu reisen
const getTwoWeekBlock = (offsetWeeks = 0) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const dayOfWeek = today.getDay() || 7; 
  const startDate = new Date(today);
  
  // Startdatum berechnen: Gehe zum letzten Montag und addiere/subtrahiere die Wochen
  startDate.setDate(today.getDate() - (dayOfWeek - 1) + (offsetWeeks * 7));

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
    case 'daily': return { cells: 14, label: '', keyPrefix: `${task.id}-daily` }; 
    case 'weekly': return { cells: task.count * 2, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
    case 'monthly': return { cells: task.count, label: 'Dieser Monat', keyPrefix: `${task.id}-month-${currentMonth}` };
    case 'yearly': return { cells: task.count, label: 'Dieses Jahr', keyPrefix: `${task.id}-year-${currentYear}` };
    default: return { cells: 14, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
  }
};

// --- HAUPT-KOMPONENTE ---
export default function HabitTracker() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  // NEU: State für die zeitliche Verschiebung
  const [weekOffset, setWeekOffset] = useState(0);
  const [block, setBlock] = useState(getTwoWeekBlock(0));
  
  const [rooms, setRooms] = useState([]);
  const [cellStatus, setCellStatus] = useState({});
  const [log, setLog] = useState([]);

  const [sortBy, setSortBy] = useState('room'); 

  const [newRoomName, setNewRoomName] = useState('Küche');
  const [newTaskName, setNewTaskName] = useState('');
  const [intervalType, setIntervalType] = useState('daily');
  const [intervalCount, setIntervalCount] = useState(1);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setSession(session));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => setSession(session));
    return () => subscription.unsubscribe();
  }, []);

  // Aktualisiert den Block, wenn der User die Pfeile drückt
  useEffect(() => {
    setBlock(getTwoWeekBlock(weekOffset));
  }, [weekOffset]);

  useEffect(() => {
    if (session) fetchData();
  }, [session, block.startDateIso]);

  // Das stündliche Update respektiert nun auch den aktuellen Offset
  useEffect(() => {
    const interval = setInterval(() => setBlock(getTwoWeekBlock(weekOffset)), 1000 * 60 * 60); 
    return () => clearInterval(interval);
  }, [weekOffset]);

  const fetchData = async () => {
    setLoading(true);
    const { data: roomsData } = await supabase.from('rooms').select('*, tasks(*)').eq('user_id', session.user.id);
    const { data: logsData } = await supabase.from('logs').select('*, tasks(name)');

    setRooms(roomsData || []);

    const newCellStatus = {};
    if (logsData) {
      logsData.forEach(l => { newCellStatus[l.period_key] = l.status; });
    }
    setCellStatus(newCellStatus);

    if (logsData) {
      const formattedLogs = logsData.map(l => ({
        id: l.id,
        taskId: l.task_id,
        taskName: l.tasks?.name || 'Gelöschte Aufgabe',
        periodKey: l.period_key,
        timestamp: new Date(l.created_at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
      })).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      setLog(formattedLogs);
    }
    
    setLoading(false);
  };

  const handleAddTask = async (e) => {
    e.preventDefault();
    if (!newTaskName.trim() || !newRoomName.trim()) return;

    let roomId;
    const existingRoom = rooms.find(r => r.name.toLowerCase() === newRoomName.toLowerCase());

    if (existingRoom) {
      roomId = existingRoom.id;
    } else {
      const { data: newRoom } = await supabase.from('rooms').insert([{ name: newRoomName, user_id: session.user.id }]).select().single();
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
      fetchData();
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

    setCellStatus(prev => ({ ...prev, [cell.key]: nextState }));

    if (nextState === 'open') {
      await supabase.from('logs').delete().match({ task_id: task.id, period_key: cell.key });
    } else {
      await supabase.from('logs').upsert({
        task_id: task.id,
        period_key: cell.key,
        status: nextState
      }, { onConflict: 'task_id, period_key' }); 
    }
    fetchData();
  };

  // --- RENDERING & DATENAUFBEREITUNG ---

const getRowData = (task, config, blockDates) => {
    const today = new Date();
    const todayIso = getLocalDateString(today);
    
    // --- NEU: Kugelsichere Startdatum-Berechnung für alle Monate und Jahre ---
    // Hilfsfunktion, um Zeitzonen-Probleme beim Parsen von "YYYY-MM-DD" zu vermeiden
    const getLocalStart = (isoString) => {
      if (!isoString) return new Date();
      const [y, m, d] = isoString.split('-').map(Number);
      return new Date(y, m - 1, d);
    };

    let blockStart;
    if (task.type === 'monthly') {
      // Extrahiert Jahr und Monat sicher aus dem Key (z.B. "123-month-2026-04")
      const parts = config.keyPrefix.split('-');
      const year = parseInt(parts[parts.length - 2], 10);
      const month = parseInt(parts[parts.length - 1], 10) - 1; // 0-basiert
      blockStart = new Date(year, month, 1);
    } else if (task.type === 'yearly') {
      const parts = config.keyPrefix.split('-');
      const year = parseInt(parts[parts.length - 1], 10);
      blockStart = new Date(year, 0, 1);
    } else {
      blockStart = getLocalStart(blockDates[0].iso);
    }

    const diffTime = today.getTime() - blockStart.getTime();
    const daysPassed = Math.max(0, diffTime / (1000 * 60 * 60 * 24));
    
    const intervalDays = { weekly: 7, monthly: 30, yearly: 365 }[task.type] || 7;

    let missCount = 0; 
    const cells = [];
    let prevColor = 'white'; 

    for (let i = 0; i < config.cells; i++) {
      const isDaily = task.type === 'daily';
      const key = (isDaily && blockDates[i]) 
        ? `${task.id}-daily-${blockDates[i].iso}` 
        : `${config.keyPrefix}-idx-${i}`;

      let rawStatus = cellStatus[key] || 'open';
      let effectiveStatus = rawStatus;
      let cascadeLevel = 0;
      let currentColor = 'white';

      if (rawStatus === 'done') {
        currentColor = 'green';
        missCount = 0; 
      } 
      // TÄGLICHE AUFGABEN
      else if (isDaily && blockDates[i]) {
        // NEU: Bezieht manuelle 'missed' Klicks bei täglichen Aufgaben ein
        if (blockDates[i].iso < todayIso || rawStatus === 'missed') {
          effectiveStatus = 'missed';
          missCount++;
          cascadeLevel = missCount;
          currentColor = cascadeLevel === 1 ? 'yellow' : 'red';
        }
      }
      // N-MAL AUFGABEN
      else {
        const idealDeadline = (i + 1) * (intervalDays / task.count);

        // NEU: Zelle wird gemahnt, wenn die Zeit abgelaufen ist ODER wenn sie manuell verpasst wurde
        if (daysPassed > idealDeadline || rawStatus === 'missed') {
          effectiveStatus = 'missed';
          
          if (prevColor === 'green' || prevColor === 'white') {
            cascadeLevel = 1; 
            currentColor = 'yellow';
          } else {
            cascadeLevel = 2; 
            currentColor = 'red';
          }
        }
      }

      cells.push({ index: i, key, rawStatus, effectiveStatus, cascadeLevel });
      prevColor = currentColor;
    }
    
    return cells;
  };

  const getCellColor = (cell) => {
    if (cell.effectiveStatus === 'done') return 'bg-green-500 hover:bg-green-600 border-green-600';
    if (cell.effectiveStatus === 'missed' || cell.cascadeLevel > 0) {
      if (cell.cascadeLevel === 1) return 'bg-yellow-400 hover:bg-yellow-500 border-yellow-500';
      return 'bg-red-500 hover:bg-red-600 border-red-600 text-white';
    }
    return 'bg-white hover:bg-gray-100 text-gray-400 border-gray-300';
  };

  const getIntervalText = (task) => {
    if (task.type === 'daily') return 'Täglich';
    const typeNames = { weekly: 'Woche', monthly: 'Monat', yearly: 'Jahr' };
    return `${task.count}x pro ${typeNames[task.type]}`;
  };

  // --- DATEN FLATTEN & SORTIEREN ---
  
  let allTasks = [];
  rooms.forEach(r => {
    (r.tasks || []).forEach(t => {
      const config = getTaskConfig(t, block.startDateIso);
      const cells = getRowData(t, config, block.dates);
      const maxCascade = Math.max(0, ...cells.map(c => c.cascadeLevel));
      
      allTasks.push({ ...t, roomName: r.name, config, cells, maxCascade });
    });
  });

  const frequentTasks = allTasks.filter(t => ['daily', 'weekly', 'monthly'].includes(t.type));
  const rareTasks = allTasks.filter(t => t.type === 'yearly');

  const sortTasks = (tasksList) => {
    return tasksList.sort((a, b) => {
      if (sortBy === 'urgency') {
        if (b.maxCascade !== a.maxCascade) return b.maxCascade - a.maxCascade;
        return a.roomName.localeCompare(b.roomName);
      } else {
        if (a.roomName !== b.roomName) return a.roomName.localeCompare(b.roomName);
        return a.name.localeCompare(b.name);
      }
    });
  };

  const renderTaskList = (tasksList) => {
    return sortTasks(tasksList).map(task => (
      <div key={task.id} className="flex items-center p-3 mb-2 bg-white border border-gray-200 rounded-lg shadow-sm hover:shadow-md transition-shadow group">
        
        <div className="w-1/4 pr-4 flex items-center justify-between border-r border-gray-100 mr-4">
          <div className="flex flex-col">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-0.5">{task.roomName}</span>
            <span className="font-semibold text-gray-800 leading-tight">{task.name}</span>
            <span className="text-[10px] text-gray-400 uppercase font-bold text-blue-500 mt-1">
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
          {task.cells.map((cell) => (
            <button
              key={cell.index}
              onClick={() => handleCellClick(task, cell)}
              className={`
                flex-1 h-10 rounded-md transition-all duration-200 shadow-sm border
                flex items-center justify-center text-xs font-medium
                ${getCellColor(cell)}
              `}
            >
              {(task.type === 'monthly' || task.type === 'yearly') && cell.rawStatus !== 'done' && (
                  <span>{cell.index + 1}. Mal</span>
              )}
            </button>
          ))}
        </div>
      </div>
    ));
  };

  if (!session) return <AuthScreen />;
  if (loading && rooms.length === 0) return <div className="p-8 text-center text-gray-500">Lade Daten aus der Cloud...</div>;

  return (
    <div className="p-8 max-w-6xl mx-auto font-sans relative">
      <div className="flex justify-between items-center mb-8">
        <h1 className="text-3xl font-bold text-gray-800">Cloud Tracker</h1>
        <div className="flex gap-4 items-center">
          <span className="text-sm text-gray-500">{session.user.email}</span>
          <button onClick={() => supabase.auth.signOut()} className="bg-gray-200 text-gray-700 px-3 py-1 rounded text-sm hover:bg-gray-300">
            Ausloggen
          </button>
        </div>
      </div>

      <form onSubmit={handleAddTask} className="mb-8 p-5 bg-white border border-gray-200 rounded-lg shadow-sm flex flex-wrap gap-4 items-end">
        {/* ... (Unverändertes Formular) ... */}
        <div className="flex-1 min-w-[150px]">
          <label className="block text-sm font-medium text-gray-700 mb-1">Raum</label>
          <input type="text" value={newRoomName} onChange={(e) => setNewRoomName(e.target.value)} className="w-full border border-gray-300 rounded-md p-2" />
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="block text-sm font-medium text-gray-700 mb-1">Aufgabe</label>
          <input type="text" value={newTaskName} onChange={(e) => setNewTaskName(e.target.value)} className="w-full border border-gray-300 rounded-md p-2" />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Intervall</label>
          <div className="flex gap-2">
            {intervalType !== 'daily' && (
              <input type="number" min="1" max="365" value={intervalCount} onChange={(e) => setIntervalCount(Number(e.target.value))} className="w-16 border border-gray-300 rounded-md p-2 text-center" />
            )}
            <select value={intervalType} onChange={(e) => { setIntervalType(e.target.value); if (e.target.value === 'daily') setIntervalCount(1); }} className="border border-gray-300 rounded-md p-2 bg-white">
              <option value="daily">Täglich</option>
              <option value="weekly">n-mal pro Woche</option>
              <option value="monthly">n-mal pro Monat</option>
              <option value="yearly">n-mal pro Jahr</option>
            </select>
          </div>
        </div>
        <button type="submit" className="bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 h-[42px]">Hinzufügen</button>
      </form>

{/* --- SORTIERUNG, NAVIGATION & KOPFZEILE --- */}
<div className="flex mb-4 relative sticky top-0 z-10 bg-white py-4 border-b border-gray-100 shadow-sm -mx-4 px-4">      <div className="w-1/4 pr-4 flex items-end gap-3 mr-4">
          <div className="flex gap-2 bg-gray-100 p-1 rounded-lg border border-gray-200">
            <button 
              onClick={() => setSortBy('room')}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${sortBy === 'room' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500 hover:text-gray-700'}`}
            >Nach Raum</button>
            <button 
              onClick={() => setSortBy('urgency')}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${sortBy === 'urgency' ? 'bg-white shadow-sm text-red-600' : 'text-gray-500 hover:text-gray-700'}`}
            >Nach Dringlichkeit</button>
          </div>
          
          {/* Pfeil Links */}
          <div className="flex flex-col items-center justify-end">
            {weekOffset !== 0 && (
               <button onClick={() => setWeekOffset(0)} className="text-[10px] text-blue-500 hover:underline mb-1 font-semibold tracking-wider uppercase">Heute</button>
            )}
            <button 
              onClick={() => setWeekOffset(prev => prev - 1)} 
              className="p-1.5 px-3 bg-white border border-gray-300 hover:bg-gray-50 rounded-md text-gray-600 shadow-sm transition-colors mb-[2px]" 
              title="Eine Woche zurück"
            >
              ◀
            </button>
          </div>
        </div>

        {/* Datums-Leiste mit Pfeil Rechts */}
        <div className="w-3/4 flex gap-1 items-end relative">
          {block.dates.map((d) => (
            <div key={d.iso} className="flex-1 text-center">
              <div className="text-xs font-bold text-gray-500">{d.display.split(' ')[0]}</div>
              <div className="text-[10px] text-gray-400">{d.display.split(' ')[1]}</div>
            </div>
          ))}
          
          {/* Pfeil Rechts (absolut positioniert, damit er das Grid nicht verschiebt) */}
          <button 
            onClick={() => setWeekOffset(prev => prev + 1)} 
            className="absolute -right-10 bottom-0 p-1.5 px-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded transition-colors mb-2" 
            title="Eine Woche vor"
          >
            ▶
          </button>
        </div>
      </div>

      {/* --- REGELMÄßIGE AUFGABEN --- */}
      <div className="mb-12">
        {renderTaskList(frequentTasks)}
      </div>

      {/* --- SELTENE AUFGABEN (Jährlich) --- */}
      {rareTasks.length > 0 && (
        <div className="mt-12 bg-gray-50 p-6 rounded-xl border border-gray-200">
          <h2 className="text-lg font-bold mb-4 text-gray-600 flex items-center gap-2">
            <span>Langzeit-Aufgaben (Seltener als monatlich)</span>
          </h2>
          {renderTaskList(rareTasks)}
        </div>
      )}

      {/* --- LOGBUCH --- */}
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
    else if (type === 'signup') alert("Registrierung erfolgreich! Bitte prüfe deine E-Mails.");
    setLoading(false);
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100 font-sans">
      <div className="p-8 bg-white shadow-xl rounded-lg w-full max-w-sm">
        <h2 className="text-3xl font-bold mb-8 text-center text-gray-800">Habit Tracker</h2>
        <input type="email" placeholder="E-Mail" className="w-full p-3 mb-4 border border-gray-300 rounded" onChange={e => setEmail(e.target.value)} />
        <input type="password" placeholder="Passwort" className="w-full p-3 mb-8 border border-gray-300 rounded" onChange={e => setPassword(e.target.value)} />
        <div className="flex flex-col gap-3">
          <button onClick={() => handleLogin('login')} disabled={loading} className="w-full bg-blue-600 text-white p-3 rounded hover:bg-blue-700">{loading ? 'Lädt...' : 'Login'}</button>
          <button onClick={() => handleLogin('signup')} disabled={loading} className="w-full bg-white text-blue-600 border border-blue-600 p-3 rounded hover:bg-blue-50">Registrieren</button>
        </div>
      </div>
    </div>
  );
}