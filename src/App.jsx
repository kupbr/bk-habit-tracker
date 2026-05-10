import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient'; 

// --- HILFSFUNKTIONEN (Unverändert) ---
const getLocalDateString = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getAbsolutePeriodString = (date, type) => {
  if (type === 'monthly') return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  if (type === 'yearly') return `${date.getFullYear()}`;
  if (type === 'weekly') {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }
  return getLocalDateString(date);
};

const getWeekBlock = (offsetWeeks = 0) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const dayOfWeek = today.getDay() || 7; 
  const startDate = new Date(today);
  
  startDate.setDate(today.getDate() - (dayOfWeek - 1) + (offsetWeeks * 7));

  const dates = [];
  for (let i = 0; i < 7; i++) { 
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
    case 'daily': return { cells: 7, label: '', keyPrefix: `${task.id}-daily` }; 
    case 'weekly': return { cells: task.count, label: '', keyPrefix: `${task.id}-weekly` }; 
    case 'monthly': return { cells: task.count, label: 'Dieser Monat', keyPrefix: `${task.id}-month-${currentMonth}` };
    case 'yearly': return { cells: task.count, label: 'Dieses Jahr', keyPrefix: `${task.id}-year-${currentYear}` };
    default: return { cells: 7, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
  }
};

// --- HAUPT-KOMPONENTE ---
export default function HabitTracker() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  // Bereichs-State
  const [areas, setAreas] = useState([]);
  const [currentAreaIndex, setCurrentAreaIndex] = useState(0);
  const [showAreaConfig, setShowAreaConfig] = useState(false);
  const [newAreaInput, setNewAreaInput] = useState('');

  const [weekOffset, setWeekOffset] = useState(0);
  const [block, setBlock] = useState(getWeekBlock(0));
  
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

  useEffect(() => {
    setBlock(getWeekBlock(weekOffset));
  }, [weekOffset]);

  useEffect(() => {
    if (session) fetchData();
  }, [session, block.startDateIso]);

  useEffect(() => {
    const interval = setInterval(() => setBlock(getWeekBlock(weekOffset)), 1000 * 60 * 60); 
    return () => clearInterval(interval);
  }, [weekOffset]);

  const fetchData = async () => {
    setLoading(true);
    
    // 1. Bereiche laden
    const { data: areasData } = await supabase.from('areas').select('*').eq('user_id', session.user.id).order('created_at', { ascending: true });
    let currentAreas = areasData || [];

    // Fallback: Wenn noch kein Bereich existiert, lege "Haushalt" an
    if (currentAreas.length === 0) {
      const { data: newArea } = await supabase.from('areas').insert([{ name: 'Haushalt', user_id: session.user.id }]).select().single();
      if (newArea) currentAreas = [newArea];
    }
    setAreas(currentAreas);

  // 2. Räume und Logs laden (UPDATE: Wir laden jetzt die verknüpften Räume gleich mit!)
    const { data: roomsData } = await supabase.from('rooms').select('*, tasks(*)').eq('user_id', session.user.id);
    
    // Die Select-Abfrage ist jetzt tiefer verschachtelt: logs -> tasks -> rooms
    const { data: logsData } = await supabase.from('logs')
      .select(`
        *,
        tasks (
          name,
          rooms (
            name
          )
        )
      `)
      .eq('user_id', session.user.id);

    setRooms(roomsData || []);

    const newCellStatus = {};
    if (logsData) {
      logsData.forEach(l => { newCellStatus[l.period_key] = l.status; });
    }
    setCellStatus(newCellStatus);

   if (logsData) {
      const formattedLogs = logsData
        .filter(l => l.status === 'done') 
        // FIX: Wir sortieren zuerst nach dem echten Computer-Datum (absteigend = b - a)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map(l => {
          const roomName = l.tasks?.rooms?.name;
          const taskName = l.tasks?.name || 'Gelöschte Aufgabe';
          const displayString = roomName ? `${roomName} - ${taskName}` : taskName;

          return {
            id: l.id,
            taskId: l.task_id,
            taskName: displayString, 
            periodKey: l.period_key,
            // Danach machen wir das Datum erst "hübsch" für die Anzeige
            timestamp: new Date(l.created_at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
          };
        });
        
      setLog(formattedLogs);
    }
    
    setLoading(false);
  };

  const activeArea = areas[currentAreaIndex];

  // --- BEREICHE VERWALTEN ---
  const handleAddArea = async (e) => {
    e.preventDefault();
    if (!newAreaInput.trim()) return;
    await supabase.from('areas').insert([{ name: newAreaInput, user_id: session.user.id }]);
    setNewAreaInput('');
    fetchData();
  };

  const handleDeleteArea = async (areaId) => {
    if (!window.confirm("Achtung: Dies löscht den Bereich! (Räume und Aufgaben bleiben derzeit als Waisen in der DB, wenn nicht anders konfiguriert). Wirklich löschen?")) return;
    await supabase.from('areas').delete().eq('id', areaId);
    if (currentAreaIndex > 0) setCurrentAreaIndex(currentAreaIndex - 1);
    fetchData();
  };

  // --- AUFGABEN VERWALTEN ---
  const handleAddTask = async (e) => {
    e.preventDefault();
    if (!newTaskName.trim() || !newRoomName.trim() || !activeArea) return;

    let roomId;
    // Wir suchen nur in Räumen, die zum aktuellen Bereich gehören
    const existingRoom = rooms.find(r => r.name.toLowerCase() === newRoomName.toLowerCase() && r.area_id === activeArea.id);

    if (existingRoom) {
      roomId = existingRoom.id;
    } else {
      // Neuer Raum wird dem aktuellen Bereich zugeordnet
      const { data: newRoom } = await supabase.from('rooms').insert([{ 
        name: newRoomName, 
        user_id: session.user.id,
        area_id: activeArea.id 
      }]).select().single();
      
      if (newRoom) roomId = newRoom.id;
    }

    if (roomId) {
      await supabase.from('tasks').insert([{
        user_id: session.user.id,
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
      await supabase.from('logs').delete().match({ task_id: task.id, period_key: cell.key, user_id: session.user.id });
    } else {
      await supabase.from('logs').upsert({
        user_id: session.user.id,
        task_id: task.id,
        period_key: cell.key,
        status: nextState
      }, { onConflict: 'task_id, period_key' }); 
    }
    fetchData();
  };

  // --- RENDERING & DATENAUFBEREITUNG (Weitgehend unverändert, bis auf Filter) ---
  const getRowData = (task, config, blockDates) => {
    const today = new Date();
    const todayIso = getLocalDateString(today);
    let slots = [];
    
    if (task.type === 'daily') {
      for(let i = 2; i >= 1; i--) {
        let d = new Date(blockDates[0].iso);
        d.setDate(d.getDate() - i);
        slots.push({ rendered: false, key: `${task.id}-daily-${getLocalDateString(d)}`, isExpired: getLocalDateString(d) < todayIso });
      }
      for(let i = 0; i < 7; i++) {
        let d = new Date(blockDates[i].iso);
        slots.push({ rendered: true, index: i, key: `${task.id}-daily-${blockDates[i].iso}`, isExpired: getLocalDateString(d) < todayIso });
      }
    } else {
      const intervalDays = { weekly: 7, monthly: 30, yearly: 365 }[task.type];
      let currentPeriodStart = new Date(blockDates[0].iso);
      let prevPeriodStart = new Date(currentPeriodStart);
      
      if (task.type === 'monthly') {
        currentPeriodStart.setDate(1);
        prevPeriodStart = new Date(currentPeriodStart.getFullYear(), currentPeriodStart.getMonth() - 1, 1);
      } else if (task.type === 'yearly') {
        currentPeriodStart.setMonth(0, 1);
        prevPeriodStart = new Date(currentPeriodStart.getFullYear() - 1, 0, 1);
      } else if (task.type === 'weekly') {
        const dayOfWeek = currentPeriodStart.getDay() || 7;
        currentPeriodStart.setDate(currentPeriodStart.getDate() - (dayOfWeek - 1));
        prevPeriodStart.setDate(currentPeriodStart.getDate() - 7);
      }

      const pushPeriodSlots = (periodStart, isRendered) => {
        const periodStr = getAbsolutePeriodString(periodStart, task.type);
        const daysPassed = (today.getTime() - periodStart.getTime()) / (1000 * 60 * 60 * 24);
        for(let i = 0; i < task.count; i++) {
          const idealDeadline = (i + 1) * (intervalDays / task.count);
          slots.push({
            rendered: isRendered,
            index: isRendered ? slots.filter(s => s.rendered).length : -1,
            key: `${task.id}-${task.type}-${periodStr}-idx-${i}`,
            isExpired: daysPassed > idealDeadline
          });
        }
      };

      pushPeriodSlots(prevPeriodStart, false);
      pushPeriodSlots(currentPeriodStart, true);
    }

    let prevColor = 'white';
    let cellsToRender = [];
    let activeSlotFound = false; 

    slots.forEach(slot => {
      let rawStatus = cellStatus[slot.key] || 'open';
      let effectiveStatus = rawStatus;
      let cascadeLevel = 0;
      let currentColor = 'white';

      let isCurrentSlot = false;
      if (!slot.isExpired && !activeSlotFound) {
        isCurrentSlot = true;
        activeSlotFound = true; 
      }
      let isFutureSlot = !slot.isExpired && !isCurrentSlot;

      if (rawStatus === 'done') {
        currentColor = 'green';
      } else {
        const inheritedBad = (prevColor === 'yellow' || prevColor === 'red');
        if (slot.isExpired || rawStatus === 'missed' || (isCurrentSlot && inheritedBad)) {
          effectiveStatus = 'missed';
          if (prevColor === 'green' || prevColor === 'white') {
            cascadeLevel = 1; currentColor = 'yellow';
          } else {
            cascadeLevel = 2; currentColor = 'red';
          }
        } else if (isFutureSlot) {
          effectiveStatus = 'open'; currentColor = 'white';
        }
      }

      if (slot.rendered) {
        cellsToRender.push({ index: slot.index, key: slot.key, rawStatus, effectiveStatus, cascadeLevel });
      }
      prevColor = currentColor;
    });

    return cellsToRender;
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

  // --- DATEN FLATTEN, FILTERN & SORTIEREN ---
  let allTasks = [];
  
  // NUR Räume des aktuell ausgewählten Bereichs verarbeiten!
  const activeRooms = rooms.filter(r => r.area_id === activeArea?.id);

  activeRooms.forEach(r => {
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
              key={cell.key}
              onClick={() => handleCellClick(task, cell)}
              className={`flex-1 h-10 rounded-md transition-all duration-200 shadow-sm border flex items-center justify-center text-xs font-medium ${getCellColor(cell)}`}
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

  // --- RENDER BEREICH KONFIGURATION ---
  if (showAreaConfig) {
    return (
      <div className="p-8 max-w-2xl mx-auto font-sans">
        <div className="flex justify-between items-center mb-8">
          <h1 className="text-3xl font-bold text-gray-800">Bereiche verwalten</h1>
          <button onClick={() => setShowAreaConfig(false)} className="bg-gray-200 text-gray-700 px-4 py-2 rounded hover:bg-gray-300">
            Zurück zum Tracker
          </button>
        </div>

        <div className="bg-white p-6 rounded-lg shadow-sm border border-gray-200 mb-8">
          <form onSubmit={handleAddArea} className="flex gap-4 items-end mb-6">
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">Neuer Bereich</label>
              <input type="text" value={newAreaInput} onChange={(e) => setNewAreaInput(e.target.value)} placeholder="z.B. Persönlich, Auto, Garten..." className="w-full border border-gray-300 rounded-md p-2" />
            </div>
            <button type="submit" className="bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 h-[42px]">Hinzufügen</button>
          </form>

          <h3 className="text-lg font-semibold text-gray-700 mb-4">Deine Bereiche</h3>
          <ul className="space-y-2">
            {areas.map(area => (
              <li key={area.id} className="flex justify-between items-center p-3 bg-gray-50 border border-gray-100 rounded">
                <span className="font-medium text-gray-800">{area.name}</span>
                {areas.length > 1 && (
                  <button onClick={() => handleDeleteArea(area.id)} className="text-red-500 hover:text-red-700 text-sm">Löschen</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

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

      {/* --- BEREICHS-NAVIGATION --- */}
      {areas.length > 0 && (
        <div className="flex justify-between items-center bg-indigo-50 border border-indigo-100 p-4 rounded-xl mb-8 shadow-sm">
          <div className="flex items-center gap-6">
            <button 
              onClick={() => setCurrentAreaIndex(prev => prev > 0 ? prev - 1 : areas.length - 1)}
              className="p-2 bg-white rounded-full shadow hover:bg-indigo-100 transition text-indigo-600"
            >
              ◀
            </button>
            <div className="text-center min-w-[200px]">
              <span className="block text-xs uppercase tracking-widest text-indigo-400 font-bold mb-1">Aktueller Bereich</span>
              <h2 className="text-2xl font-black text-indigo-900">{activeArea?.name}</h2>
            </div>
            <button 
              onClick={() => setCurrentAreaIndex(prev => prev < areas.length - 1 ? prev + 1 : 0)}
              className="p-2 bg-white rounded-full shadow hover:bg-indigo-100 transition text-indigo-600"
            >
              ▶
            </button>
          </div>
          <button onClick={() => setShowAreaConfig(true)} className="flex items-center gap-2 text-indigo-600 bg-white px-4 py-2 rounded-lg shadow-sm hover:bg-indigo-100 transition font-medium border border-indigo-200">
            <span>⚙️</span> Bereiche verwalten
          </button>
        </div>
      )}

      <form onSubmit={handleAddTask} className="mb-8 p-5 bg-white border border-gray-200 rounded-lg shadow-sm flex flex-wrap gap-4 items-end">
        <div className="flex-1 min-w-[150px]">
          <label className="block text-sm font-medium text-gray-700 mb-1">Kategorie / Raum</label>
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
      <div className="flex mb-4 relative sticky top-0 z-10 bg-white py-4 border-b border-gray-100 shadow-sm -mx-4 px-4">
        <div className="w-1/4 pr-4 flex items-end gap-3 mr-4">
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

        <div className="w-3/4 flex gap-1 items-end relative">
          {block.dates.map((d) => (
            <div key={d.iso} className="flex-1 text-center">
              <div className="text-xs font-bold text-gray-500">{d.display.split(' ')[0]}</div>
              <div className="text-[10px] text-gray-400">{d.display.split(' ')[1]}</div>
            </div>
          ))}
          
          <button 
            onClick={() => setWeekOffset(prev => prev + 1)} 
            className="absolute -right-10 bottom-0 p-1.5 px-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded transition-colors mb-2" 
            title="Eine Woche vor"
          >
            ▶
          </button>
        </div>
      </div>

      <div className="mb-12">
        {frequentTasks.length === 0 ? (
           <div className="text-center py-12 bg-gray-50 rounded-lg border border-dashed border-gray-300 text-gray-500">
             Keine Aufgaben in diesem Bereich gefunden. Füge oben eine hinzu!
           </div>
        ) : (
          renderTaskList(frequentTasks)
        )}
      </div>

      {rareTasks.length > 0 && (
        <div className="mt-12 bg-gray-50 p-6 rounded-xl border border-gray-200">
          <h2 className="text-lg font-bold mb-4 text-gray-600 flex items-center gap-2">
            <span>Langzeit-Aufgaben (Seltener als monatlich)</span>
          </h2>
          {renderTaskList(rareTasks)}
        </div>
      )}

      <div className="mt-12 bg-white border border-gray-200 rounded-lg p-5 shadow-sm">
        <h2 className="text-xl font-bold mb-4 text-gray-800">Aktivitäten-Log (Alle Bereiche)</h2>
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