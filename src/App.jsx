import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient'; 

// --- HILFSFUNKTIONEN ---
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

  // Bereichs-States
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
  const [newEffort, setNewEffort] = useState('mittel');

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

    if (currentAreas.length === 0) {
      const { data: newArea } = await supabase.from('areas').insert([{ name: 'Haushalt', user_id: session.user.id }]).select().single();
      if (newArea) currentAreas = [newArea];
    }
    setAreas(currentAreas);

    // 2. Räume und tief verschachtelte Logs laden
    const { data: roomsData } = await supabase.from('rooms').select('*, tasks(*)').eq('user_id', session.user.id);
    const { data: logsData } = await supabase.from('logs').select('*, tasks(name, rooms(name))').eq('user_id', session.user.id);

    setRooms(roomsData || []);

    const newCellStatus = {};
    if (logsData) {
      logsData.forEach(l => { newCellStatus[l.period_key] = l.status; });
    }
    setCellStatus(newCellStatus);

    if (logsData) {
      const formattedLogs = logsData
        .filter(l => l.status === 'done') 
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)) // Sortierung vor dem String-Mapping
        .map(l => {
          const roomName = l.tasks?.rooms?.name;
          const taskName = l.tasks?.name || 'Gelöschte Aufgabe';
          const displayString = roomName ? `${roomName} - ${taskName}` : taskName;

          return {
            id: l.id,
            taskId: l.task_id,
            taskName: displayString, 
            periodKey: l.period_key,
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
    if (!window.confirm("Achtung: Dies löscht den Bereich! Wirklich löschen?")) return;
    await supabase.from('areas').delete().eq('id', areaId);
    if (currentAreaIndex > 0) setCurrentAreaIndex(currentAreaIndex - 1);
    fetchData();
  };

  // --- AUFGABEN VERWALTEN ---
  const handleAddTask = async (e) => {
    e.preventDefault();
    if (!newTaskName.trim() || !newRoomName.trim() || !activeArea) return;

    let roomId;
    const existingRoom = rooms.find(r => r.name.toLowerCase() === newRoomName.toLowerCase() && r.area_id === activeArea.id);

    if (existingRoom) {
      roomId = existingRoom.id;
    } else {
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
        count: intervalType === 'daily' ? 1 : intervalCount,
        aufwand: newEffort
      }]);
      setNewTaskName('');
      fetchData();
    }
  };

  const EFFORT_ORDER = ['einfach', 'mittel', 'schwer'];
  const handleCycleEffort = async (task) => {
    const current = EFFORT_ORDER.indexOf(task.aufwand || 'mittel');
    const next = EFFORT_ORDER[(current + 1) % EFFORT_ORDER.length];
    setRooms(prev => prev.map(r => ({ ...r, tasks: (r.tasks || []).map(t => t.id === task.id ? { ...t, aufwand: next } : t) })));
    await supabase.from('tasks').update({ aufwand: next }).eq('id', task.id);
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

  // --- RENDERING & DATENAUFBEREITUNG ---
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

  const getEffortClass = (aufwand) => {
    if (aufwand === 'einfach') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (aufwand === 'schwer') return 'bg-purple-50 text-purple-700 border-purple-200';
    return 'bg-amber-50 text-amber-700 border-amber-200';
  };

  const getIntervalText = (task) => {
    if (task.type === 'daily') return 'Täglich';
    const typeNames = { weekly: 'Woche', monthly: 'Monat', yearly: 'Jahr' };
    return `${task.count}x / ${typeNames[task.type]}`;
  };

  // --- DATA FLATTEN & RESPONSIVE FILTER ---
  let allTasks = [];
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
      <div key={task.id} className="flex flex-col md:flex-row md:items-center p-2 sm:p-3 mb-2 bg-white border border-gray-200 rounded-lg shadow-sm hover:shadow-md transition-shadow group gap-2 md:gap-0">
        
        {/* Mobile & PC optimierte linke Spalte */}
        <div className="w-full md:w-1/4 pr-0 md:pr-4 flex items-center justify-between md:border-r border-gray-100 mr-0 md:mr-4">
          <div className="flex flex-col">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{task.roomName}</span>
            <span className="font-semibold text-gray-800 text-sm md:text-base leading-tight">{task.name}</span>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-[9px] text-blue-500 font-bold uppercase">{getIntervalText(task)}</span>
              <button
                onClick={() => handleCycleEffort(task)}
                className={`text-[9px] font-bold uppercase px-1.5 py-px rounded border ${getEffortClass(task.aufwand)}`}
                title="Aufwand ändern (antippen)"
              >{task.aufwand || 'mittel'}</button>
            </div>
          </div>
          <button
            onClick={() => handleDeleteTask(task.id)}
            className="text-red-400 hover:text-red-600 md:opacity-0 group-hover:opacity-100 transition-opacity p-2 md:p-1 rounded hover:bg-red-50 text-sm"
            title="Aufgabe löschen"
          >✕</button>
        </div>
        
        {/* Mobile & PC optimierte Klick-Zellen */}
        <div className="w-full md:w-3/4 flex gap-1 h-9 md:h-10">
          {task.cells.map((cell) => (
            <button
              key={cell.key}
              onClick={() => handleCellClick(task, cell)}
              className={`flex-1 rounded-md transition-all duration-200 shadow-sm border flex items-center justify-center text-[11px] font-medium min-w-0 ${getCellColor(cell)}`}
            >
              {(task.type === 'monthly' || task.type === 'yearly') && cell.rawStatus !== 'done' && (
                <span className="truncate px-0.5">{cell.index + 1}.M</span>
              )}
            </button>
          ))}
        </div>
      </div>
    ));
  };

  if (!session) return <AuthScreen />;

  // --- CONFIG SURFACE (BEREICHE) ---
  if (showAreaConfig) {
    return (
      <div className="p-4 sm:p-8 max-w-2xl mx-auto font-sans text-gray-800">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-2xl font-bold">Bereiche verwalten</h1>
          <button onClick={() => setShowAreaConfig(false)} className="bg-gray-200 text-gray-700 px-3 py-1.5 rounded-lg text-sm hover:bg-gray-300 transition-colors">
            Zurück
          </button>
        </div>

        <div className="bg-white p-4 sm:p-6 rounded-xl shadow-sm border border-gray-200 mb-8">
          <form onSubmit={handleAddArea} className="flex gap-3 items-end mb-6">
            <div className="flex-1">
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Neuer Bereich</label>
              <input type="text" value={newAreaInput} onChange={(e) => setNewAreaInput(e.target.value)} placeholder="z.B. Persönlich, Auto..." className="w-full border border-gray-300 rounded-lg p-2 text-sm outline-none" />
            </div>
            <button type="submit" className="bg-blue-600 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-blue-700 h-[38px]">Hinzufügen</button>
          </form>

          <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider mb-3">Deine Bereiche</h3>
          <ul className="space-y-2">
            {areas.map(area => (
              <li key={area.id} className="flex justify-between items-center p-3 bg-gray-50 border border-gray-200 rounded-lg">
                <span className="font-medium">{area.name}</span>
                {areas.length > 1 && (
                  <button onClick={() => handleDeleteArea(area.id)} className="text-red-500 hover:text-red-700 text-sm font-medium">Löschen</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  if (loading && rooms.length === 0) return <div className="p-8 text-center text-gray-500 text-sm">Lade Daten aus der Cloud...</div>;

  return (
    <div className="p-3 sm:p-6 max-w-4xl mx-auto font-sans relative text-gray-800 bg-gray-50/50 min-h-screen">
      
      {/* APP HEADER */}
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-black text-gray-900 tracking-tight">Cloud Tracker</h1>
        <div className="flex gap-3 items-center">
          <span className="text-xs text-gray-400 hidden sm:inline">{session.user.email}</span>
          <button onClick={() => supabase.auth.signOut()} className="bg-gray-200/80 text-gray-700 px-2.5 py-1 rounded-md text-xs hover:bg-gray-300 transition-colors">
            Ausloggen
          </button>
        </div>
      </div>

      {/* COMPACT RESPONSIVE BEREICHS-NAV */}
      {areas.length > 0 && (
        <div className="flex flex-col sm:flex-row justify-between items-center bg-indigo-50 border border-indigo-100 p-3 rounded-xl mb-6 shadow-sm gap-3 sm:gap-0">
          <div className="flex items-center gap-4 w-full sm:w-auto justify-between sm:justify-start">
            <button 
              onClick={() => setCurrentAreaIndex(prev => prev > 0 ? prev - 1 : areas.length - 1)}
              className="p-1.5 bg-white rounded-full shadow hover:bg-indigo-100 text-indigo-600 transition"
            >◀</button>
            <div className="text-center min-w-[140px]">
              <span className="block text-[9px] uppercase tracking-widest text-indigo-400 font-bold">Bereich</span>
              <h2 className="text-lg font-black text-indigo-900 leading-tight">{activeArea?.name}</h2>
            </div>
            <button 
              onClick={() => setCurrentAreaIndex(prev => prev < areas.length - 1 ? prev + 1 : 0)}
              className="p-1.5 bg-white rounded-full shadow hover:bg-indigo-100 text-indigo-600 transition"
            >▶</button>
          </div>
          <button onClick={() => setShowAreaConfig(true)} className="flex items-center gap-1.5 text-xs text-indigo-700 bg-white px-3 py-1.5 rounded-lg shadow-sm hover:bg-indigo-100 transition font-bold border border-indigo-200 w-full sm:w-auto justify-center">
            <span>⚙️</span> Bereiche verwalten
          </button>
        </div>
      )}

      {/* COMPACT RESPONSIVE FORM */}
      <form onSubmit={handleAddTask} className="mb-6 p-4 bg-white border border-gray-200 rounded-xl shadow-sm grid grid-cols-1 sm:grid-cols-2 md:flex md:items-end gap-3">
        <div className="flex-1">
          <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Kategorie / Raum</label>
          <input type="text" value={newRoomName} onChange={(e) => setNewRoomName(e.target.value)} className="w-full border border-gray-300 rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none" />
        </div>
        <div className="flex-1">
          <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Aufgabe</label>
          <input type="text" value={newTaskName} onChange={(e) => setNewTaskName(e.target.value)} className="w-full border border-gray-300 rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none" />
        </div>
        <div className="sm:col-span-2 md:col-span-1">
          <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Intervall</label>
          <div className="flex gap-2">
            {intervalType !== 'daily' && (
              <input type="number" min="1" max="365" value={intervalCount} onChange={(e) => setIntervalCount(Number(e.target.value))} className="w-14 border border-gray-300 rounded-lg p-2 text-center text-sm" />
            )}
            <select value={intervalType} onChange={(e) => { setIntervalType(e.target.value); if (e.target.value === 'daily') setIntervalCount(1); }} className="flex-1 md:w-44 border border-gray-300 rounded-lg p-2 bg-white text-sm">
              <option value="daily">Täglich</option>
              <option value="weekly">pro Woche</option>
              <option value="monthly">pro Monat</option>
              <option value="yearly">pro Jahr</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Aufwand</label>
          <select value={newEffort} onChange={(e) => setNewEffort(e.target.value)} className="w-full md:w-28 border border-gray-300 rounded-lg p-2 bg-white text-sm">
            <option value="einfach">Einfach</option>
            <option value="mittel">Mittel</option>
            <option value="schwer">Schwer</option>
          </select>
        </div>
        <button type="submit" className="bg-blue-600 text-white font-medium text-sm px-5 py-2 rounded-lg hover:bg-blue-700 h-[38px] w-full md:w-auto transition-colors sm:col-span-2 md:col-span-1 mt-2 md:mt-0">
          Hinzufügen
        </button>
      </form>

      {/* FILTER & KALENDER-NAVIGATION */}
      <div className="flex mb-3 relative sticky top-0 z-10 bg-gray-50 py-3 border-b border-gray-200 -mx-3 px-3">
        <div className="w-1/4 pr-2 flex items-end gap-1.5 mr-4">
          <div className="flex gap-1 bg-gray-200 p-1 rounded-lg text-[11px] font-bold">
            <button 
              onClick={() => setSortBy('room')}
              className={`px-2 py-1 rounded-md transition-colors ${sortBy === 'room' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500'}`}
            >Raum</button>
            <button 
              onClick={() => setSortBy('urgency')}
              className={`px-2 py-1 rounded-md transition-colors ${sortBy === 'urgency' ? 'bg-white shadow-sm text-red-600' : 'text-gray-500'}`}
            >⚠️</button>
          </div>
          
          <div className="flex flex-col items-center justify-end">
            {weekOffset !== 0 && (
               <button onClick={() => setWeekOffset(0)} className="text-[9px] text-blue-500 hover:underline font-bold uppercase mb-0.5 tracking-wider">Jetzt</button>
            )}
            <button 
              onClick={() => setWeekOffset(prev => prev - 1)} 
              className="p-1 px-2.5 bg-white border border-gray-300 hover:bg-gray-100 rounded-md text-xs text-gray-600 shadow-sm" 
            >◀</button>
          </div>
        </div>

        {/* Kurze Wochentage & Zahlen für Mobile optimiert */}
        <div className="w-3/4 flex gap-1 items-end relative">
          {block.dates.map((d) => (
            <div key={d.iso} className="flex-1 text-center min-w-0">
              <div className="text-[10px] md:text-xs font-bold text-gray-500 uppercase truncate">
                {d.display.split(' ')[0].substring(0, 2)}
              </div>
              <div className="text-[9px] text-gray-400 font-mono mt-0.5">
                {d.display.split(' ')[1].split('.')[0]}
              </div>
            </div>
          ))}
          
          <button 
            onClick={() => setWeekOffset(prev => prev + 1)} 
            className="absolute -right-8 bottom-0 p-1 px-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-200 rounded transition-colors" 
          >▶</button>
        </div>
      </div>

      {/* HAUPT-TASKLISTE */}
      <div className="mb-8">
        {frequentTasks.length === 0 ? (
           <div className="text-center py-8 bg-white rounded-xl border border-dashed border-gray-300 text-sm text-gray-400 italic">
             Keine Aufgaben in diesem Bereich.
           </div>
        ) : (
          renderTaskList(frequentTasks)
        )}
      </div>

      {/* LANGZEITAUFGABEN */}
      {rareTasks.length > 0 && (
        <div className="mt-8 bg-gray-100 p-4 rounded-xl border border-gray-200">
          <h2 className="text-xs font-bold tracking-wider uppercase mb-3 text-gray-500">Langzeit-Aufgaben</h2>
          {renderTaskList(rareTasks)}
        </div>
      )}

      {/* AKTIVITÄTEN-LOG */}
      <div className="mt-8 bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
        <h2 className="text-sm font-bold uppercase tracking-wider mb-3 text-gray-400">Aktivitäten-Log (Alle Bereiche)</h2>
        {log.length === 0 ? (
          <p className="text-xs text-gray-400 italic">Noch keine Aufgaben erledigt.</p>
        ) : (
          <ul className="max-h-48 overflow-y-auto space-y-2 divide-y divide-gray-50 text-xs">
            {log.map(entry => (
              <li key={entry.id} className="pt-2 first:pt-0 flex justify-between gap-4">
                <span className="font-medium"><span className="text-green-600 font-bold mr-1">✓</span> {entry.taskName}</span>
                <span className="text-gray-400 font-mono shrink-0">{entry.timestamp}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// --- LOGIN INTERFACE ---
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
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-50 font-sans p-4">
      <div className="p-6 bg-white shadow-xl rounded-2xl w-full max-w-sm border border-gray-100">
        <h2 className="text-2xl font-black mb-6 text-center text-gray-800 tracking-tight">Habit Tracker</h2>
        <input type="email" placeholder="E-Mail" className="w-full p-3 mb-3 border border-gray-300 rounded-lg text-sm outline-none" onChange={e => setEmail(e.target.value)} />
        <input type="password" placeholder="Passwort" className="w-full p-3 mb-6 border border-gray-300 rounded-lg text-sm outline-none" onChange={e => setPassword(e.target.value)} />
        <div className="flex flex-col gap-2">
          <button onClick={() => handleLogin('login')} disabled={loading} className="w-full bg-blue-600 font-medium text-sm text-white p-3 rounded-lg hover:bg-blue-700 transition-colors">{loading ? 'Lädt...' : 'Login'}</button>
          <button onClick={() => handleLogin('signup')} disabled={loading} className="w-full bg-white font-medium text-sm text-blue-600 border border-blue-600 p-3 rounded-lg hover:bg-blue-50 transition-colors">Registrieren</button>
        </div>
      </div>
    </div>
  );
}