import React, { useState, useEffect } from 'react';

const initialData = [];

// Hilfsfunktion: Berechnet das lokale Datum sicher im Format YYYY-MM-DD
const getLocalDateString = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Berechnet das 14-Tage Fenster (Aktueller Montag bis Sonntag nächste Woche)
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
  
  return { 
    startDateIso: getLocalDateString(startDate), 
    dates 
  };
};

const getTaskConfig = (task, blockStartDate) => {
  const d = new Date(blockStartDate);
  const currentMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const currentYear = `${d.getFullYear()}`;

  switch (task.type) {
    case 'daily':
      return { cells: 14, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
    case 'weekly':
      return { cells: task.count * 2, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
    case 'monthly':
      return { cells: task.count, label: 'Dieser Monat', keyPrefix: `${task.id}-month-${currentMonth}` };
    case 'yearly':
      return { cells: task.count, label: 'Dieses Jahr', keyPrefix: `${task.id}-year-${currentYear}` };
    default:
      return { cells: 14, label: '', keyPrefix: `${task.id}-${blockStartDate}` };
  }
};

export default function HabitTracker() {
  const [block, setBlock] = useState(getTwoWeekBlock());

  const [rooms, setRooms] = useState(() => {
    const saved = localStorage.getItem('habitRoomsBlock');
    return saved ? JSON.parse(saved) : initialData;
  });

  const [cellStatus, setCellStatus] = useState(() => {
    const saved = localStorage.getItem('habitStatusBlock');
    return saved ? JSON.parse(saved) : {};
  });

  const [log, setLog] = useState(() => {
    const saved = localStorage.getItem('habitLogBlock');
    return saved ? JSON.parse(saved) : [];
  });

  const [newTaskName, setNewTaskName] = useState('');
  const [newRoomName, setNewRoomName] = useState('Küche');
  const [intervalType, setIntervalType] = useState('weekly');
  const [intervalCount, setIntervalCount] = useState(1);

  useEffect(() => { localStorage.setItem('habitRoomsBlock', JSON.stringify(rooms)); }, [rooms]);
  useEffect(() => { localStorage.setItem('habitStatusBlock', JSON.stringify(cellStatus)); }, [cellStatus]);
  useEffect(() => { localStorage.setItem('habitLogBlock', JSON.stringify(log)); }, [log]);

  useEffect(() => {
    const interval = setInterval(() => { setBlock(getTwoWeekBlock()); }, 1000 * 60 * 60); 
    return () => clearInterval(interval);
  }, []);

const handleAddTask = (e) => {
  e.preventDefault();
  if (!newTaskName.trim() || !newRoomName.trim()) return;

  const newTask = {
    id: 't_' + Date.now(),
    name: newTaskName,
    type: intervalType,
    count: intervalCount === 'daily' ? 1 : intervalCount
  };

  setRooms(prevRooms => {
    const existingRoomIndex = prevRooms.findIndex(
      r => r.room.toLowerCase() === newRoomName.toLowerCase()
    );

    if (existingRoomIndex >= 0) {
      // Wir erstellen ein komplett neues Array...
      return prevRooms.map((room, index) => {
        if (index === existingRoomIndex) {
          // ...und für den betroffenen Raum ein komplett neues Objekt
          return {
            ...room,
            tasks: [...room.tasks, newTask] // Neue Liste mit der neuen Aufgabe
          };
        }
        return room; // Alle anderen Räume bleiben, wie sie sind
      });
    } else {
      // Neuer Raum: Einfach hinten anfügen
      return [...prevRooms, { room: newRoomName, tasks: [newTask] }];
    }
  });
  
  setNewTaskName(''); 
};

  const handleDeleteTask = (roomName, taskId) => {
    if (!window.confirm("Möchtest du diese Aufgabe wirklich löschen? Historische Log-Einträge bleiben erhalten.")) return;
    setRooms(prevRooms => prevRooms.map(room => {
      if (room.room === roomName) return { ...room, tasks: room.tasks.filter(task => task.id !== taskId) };
      return room;
    }).filter(room => room.tasks.length > 0));
  };

  // --- NEU: Dynamische Berechnung der Zellen-Zustände ---
  const getRowData = (task, config, blockDates) => {
    const todayIso = getLocalDateString(new Date());
    let missCount = 0;
    const cells = [];

    for (let i = 0; i < config.cells; i++) {
      const key = `${config.keyPrefix}-idx-${i}`;
      let rawStatus = cellStatus[key] || 'open';
      let effectiveStatus = rawStatus;

      // Die Magie: Wenn eine tägliche Aufgabe in der Vergangenheit liegt und nicht 'done' ist -> automatisch 'missed'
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

  // Klick-Logik aktualisiert, um mit den smarten Auto-Zuständen umzugehen
  const handleCellClick = (task, cell) => {
    setCellStatus(prev => {
      let nextState = 'open';

      // Wenn die Zelle vom System automatisch auf 'missed' gesetzt wurde, 
      // der *gespeicherte* Status aber noch 'open' ist (du hast sie vergessen).
      if (cell.effectiveStatus === 'missed' && cell.rawStatus === 'open') {
        nextState = 'done'; // Erster Klick: Doch noch erledigt eintragen!
      } else {
        // Normale manuelle Klick-Reihenfolge
        if (cell.rawStatus === 'open') nextState = 'done';
        else if (cell.rawStatus === 'done') nextState = 'missed';
        else nextState = 'open';
      }

      if (nextState === 'done') {
        const logEntry = {
          id: Date.now(),
          taskId: task.id,
          taskName: task.name,
          periodKey: cell.key,
          timestamp: new Date().toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
        };
        setLog(prevLog => [logEntry, ...prevLog]); 
      } else if (cell.rawStatus === 'done') {
        setLog(prevLog => prevLog.filter(entry => entry.periodKey !== cell.key));
      }

      return { ...prev, [cell.key]: nextState };
    });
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

  return (
    <div className="p-8 max-w-6xl mx-auto font-sans">
      <div className="flex justify-between items-center mb-8">
        <h1 className="text-3xl font-bold text-gray-800">Habit Tracker</h1>
        <button 
          onClick={() => { if(window.confirm('Alles komplett löschen?')) { localStorage.clear(); window.location.reload(); } }}
          className="bg-red-100 text-red-600 px-4 py-2 rounded-md hover:bg-red-200 text-sm font-semibold"
        >
          Reset
        </button>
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
        <div key={roomData.room} className="mb-8 bg-white border border-gray-200 rounded-lg overflow-hidden shadow-sm">
          <div className="bg-gray-800 text-white p-3 font-semibold text-lg">
            {roomData.room}
          </div>
          
          <div className="p-5">
            {roomData.tasks.map(task => {
              const config = getTaskConfig(task, block.startDateIso);
              // Hier holen wir uns die smarten Zellen-Daten für die ganze Zeile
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
                      onClick={() => handleDeleteTask(roomData.room, task.id)}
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