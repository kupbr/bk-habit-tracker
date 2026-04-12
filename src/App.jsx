import React, { useState } from 'react';

// Wir starten mit einem leeren Array (oder du lässt die Beispieldaten drin)
const initialData = [
  {
    room: "Küche",
    tasks: [
      { id: 't1', name: 'Boden wischen', frequency: 'daily', span: 1 },
      { id: 't2', name: 'Müll rausbringen', frequency: 'twice-weekly', span: 3.5 }
    ]
  }
];

const days = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

export default function HabitTracker() {
  // --- NEU: State für die Räume und Aufgaben ---
  const [rooms, setRooms] = useState(initialData);
  
  // --- NEU: States für das Eingabeformular ---
  const [newTaskName, setNewTaskName] = useState('');
  const [newRoomName, setNewRoomName] = useState('Küche'); // Standardwert
  const [newFrequency, setNewFrequency] = useState('daily');

  const [cellStatus, setCellStatus] = useState({});

  // --- NEU: Funktion zum Hinzufügen einer neuen Aufgabe ---
  const handleAddTask = (e) => {
    e.preventDefault(); // Verhindert das Neuladen der Seite
    if (!newTaskName.trim() || !newRoomName.trim()) return;

    // Spaltenbreite basierend auf der Häufigkeit berechnen
    let span = 1;
    if (newFrequency === 'twice-weekly') span = 3.5;
    if (newFrequency === 'weekly') span = 7;

    const newTask = {
      id: 't_' + Date.now(), // Generiert eine eindeutige ID
      name: newTaskName,
      frequency: newFrequency,
      span: span
    };

    setRooms(prevRooms => {
      // Prüfen, ob der Raum schon existiert
      const existingRoomIndex = prevRooms.findIndex(r => r.room.toLowerCase() === newRoomName.toLowerCase());

      if (existingRoomIndex >= 0) {
        // Raum existiert -> Aufgabe anhängen
        const updatedRooms = [...prevRooms];
        updatedRooms[existingRoomIndex].tasks.push(newTask);
        return updatedRooms;
      } else {
        // Neuer Raum -> komplett neu anlegen
        return [...prevRooms, { room: newRoomName, tasks: [newTask] }];
      }
    });

    // Eingabefeld für den Aufgabennamen leeren
    setNewTaskName(''); 
  };

  // --- Bestehende Logik (Zellenklick, Farbkaskade) ---
  const handleCellClick = (taskId, index, totalCells) => {
    setCellStatus(prev => {
      const key = `${taskId}-${index}`;
      const current = prev[key] || 'open';
      let nextState = 'open';

      if (current === 'open') nextState = 'done';
      else if (current === 'done') nextState = 'missed';
      else nextState = 'open';

      const newState = { ...prev, [key]: nextState };
      return calculateCascade(taskId, totalCells, newState);
    });
  };

  const calculateCascade = (taskId, totalCells, state) => {
    let missCount = 0;
    const newState = { ...state };

    for (let i = 0; i < totalCells; i++) {
      const key = `${taskId}-${i}`;
      const status = newState[key];

      if (status === 'done') {
        missCount = 0;
      } else if (status === 'missed' || (status === 'open' && missCount > 0)) {
        missCount++;
        newState[`${key}-cascade`] = missCount; 
      } else {
        missCount = 0;
        newState[`${key}-cascade`] = 0;
      }
    }
    return newState;
  };

  const getCellColor = (taskId, index) => {
    const status = cellStatus[`${taskId}-${index}`];
    const cascadeLevel = cellStatus[`${taskId}-${index}-cascade`];

    if (status === 'done') return 'bg-green-500 hover:bg-green-600';
    if (status === 'missed' || cascadeLevel > 0) {
      if (cascadeLevel === 1) return 'bg-yellow-400 hover:bg-yellow-500';
      return 'bg-red-500 hover:bg-red-600';
    }
    return 'bg-white hover:bg-gray-100';
  };

  return (
    <div className="p-8 max-w-4xl mx-auto font-sans">
      <h1 className="text-3xl font-bold mb-8 text-gray-800">Raum- & Aufgaben-Planer</h1>

      {/* --- NEU: Das Formular --- */}
      <form onSubmit={handleAddTask} className="mb-8 p-5 bg-white border border-gray-200 rounded-lg shadow-sm flex gap-4 items-end">
        <div className="flex-1">
          <label className="block text-sm font-medium text-gray-700 mb-1">Raum</label>
          <input 
            type="text" 
            value={newRoomName} 
            onChange={(e) => setNewRoomName(e.target.value)}
            className="w-full border border-gray-300 rounded-md p-2"
            placeholder="z.B. Bad, Garten..."
          />
        </div>
        <div className="flex-1">
          <label className="block text-sm font-medium text-gray-700 mb-1">Aufgabe</label>
          <input 
            type="text" 
            value={newTaskName} 
            onChange={(e) => setNewTaskName(e.target.value)}
            className="w-full border border-gray-300 rounded-md p-2"
            placeholder="z.B. Fenster putzen"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Intervall</label>
          <select 
            value={newFrequency} 
            onChange={(e) => setNewFrequency(e.target.value)}
            className="border border-gray-300 rounded-md p-2 bg-white"
          >
            <option value="daily">Täglich</option>
            <option value="twice-weekly">2x pro Woche</option>
            <option value="weekly">Wöchentlich</option>
          </select>
        </div>
        <button type="submit" className="bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 transition-colors font-medium">
          Hinzufügen
        </button>
      </form>

      {/* --- Anzeige der Räume (nutzt jetzt `rooms` statt `initialData`) --- */}
      {rooms.map(roomData => (
        <div key={roomData.room} className="mb-8 bg-white border border-gray-200 rounded-lg overflow-hidden shadow-sm">
          <div className="bg-gray-800 text-white p-3 font-semibold text-lg">
            {roomData.room}
          </div>
          
          <div className="p-5">
            {roomData.tasks.map(task => {
              const totalCells = Math.round(7 / task.span);

              return (
                <div key={task.id} className="flex items-center mb-5 last:mb-0">
                  <div className="w-1/4 pr-4 font-medium text-gray-700">
                    {task.name}
                  </div>
                  
                  <div className="w-3/4 grid grid-cols-7 gap-2">
                    {Array.from({ length: totalCells }).map((_, i) => (
                      <button
                        key={i}
                        onClick={() => handleCellClick(task.id, i, totalCells)}
                        style={{ gridColumn: `span ${task.span}` }}
                        className={`
                          h-14 rounded-md transition-all duration-200 shadow-sm border border-gray-300
                          ${getCellColor(task.id, i)}
                        `}
                        title="Klicken zum Ändern"
                      >
                        {task.frequency === 'daily' && (
                          <span className="text-xs font-semibold text-gray-600">
                            {days[i]}
                          </span>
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
    </div>
  );
}