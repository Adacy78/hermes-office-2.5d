// Données saisies à la main pour la carte « Bureau Studio » (assets/maps/studio-bureau/scene.glb).
// Le reste (postes, orientation, emplacements des secrétaires) est détecté automatiquement
// par analyze-map.mjs à partir de la géométrie. Unités de la scène : ≈ 3,2 unités = 1 m.

export default {
  id: 'studio-bureau',
  name: 'Bureau Studio',
  tier: 'free',
  unitsPerMeter: 3.2,
  // Zones rectangulaires [x0, z0, x1, z1], testées dans l'ordre (la première qui contient le point gagne).
  // « room » regroupe les zones sans cloison entre elles (portée de la voix, perception).
  zones: [
    { id: 'sanitaires', label: 'Sanitaires', rect: [-19, 8.8, -11.5, 15.4], room: 'sanitaires' },
    { id: 'cuisine', label: 'Kitchenette', rect: [-11.5, 8.75, 3.5, 15.4], room: 'cuisine' },
    { id: 'hall', label: 'Hall d’entrée', rect: [-19, -15, -12.5, -8.6], room: 'plateau_ouest' },
    { id: 'accueil', label: 'Accueil', rect: [-19, -8.6, -12.5, 8.8], room: 'plateau_ouest' },
    { id: 'open_space', label: 'Open space', rect: [-12.5, -8.6, 0, 8.75], room: 'plateau_ouest' },
    { id: 'reunion', label: 'Salle de réunion', rect: [0, -8.6, 14.7, 2.5], room: 'salle_est' },
    { id: 'direction', label: 'Bureau de direction', rect: [3.5, 2.5, 14.7, 15.4], room: 'salle_est' },
    { id: 'circulation', label: 'Circulation', rect: [0, 2.5, 3.5, 8.75], room: 'salle_est' },
    { id: 'terrasse', label: 'Terrasse', rect: [14.7, -7.5, 19.3, 13.2], room: 'terrasse' },
  ],
  // Meshes contenant des sièges (souvent fusionnés) → détection automatique.
  seatSources: {
    chairs: 'Executive office chair', // bureaux, accueil, réunion
    directorSeats: { seat: 'seat', back: 'seat.back' }, // fauteuil direction + visiteurs
    lounges: 'cover', // chaises longues de la terrasse
  },
  interactables: [
    { id: 'coffee', type: 'coffee_machine', label: 'Machine à café', pos: [-10.35, 3.2, 10.56], stand: [-10.35, 12.0], slots: 2 },
    { id: 'printer', type: 'printer', label: 'Imprimante', pos: [12.15, 2.8, 12.3], stand: [10.4, 12.6], slots: 1 },
    { id: 'reception_desk', type: 'reception', label: 'Comptoir d’accueil', pos: [-15.55, 3.0, 4.53], stand: [-13.6, 4.5], slots: 1 },
    { id: 'entrance', type: 'door', label: 'Entrée', pos: [-17.4, 3.9, -13.2], stand: [-15.8, -11.5], slots: 3 },
    { id: 'restroom', type: 'restroom', label: 'Sanitaires', pos: [-17.0, 2.0, 13.0], stand: [-14.5, 10.5], slots: 1 },
  ],
  // Emplacements muraux pour les fenêtres holographiques (centre, normale, taille en unités).
  holoSlots: [
    { id: 'HOLO_kanban', label: 'Tableau Kanban', pos: [-5.85, 4.3, -8.4], normal: [0, 0, 1], size: [4.2, 2.6], default: 'kanban' },
    { id: 'HOLO_meeting', label: 'Écran de réunion', pos: [7.2, 4.4, -8.4], normal: [0, 0, 1], size: [6.4, 3.4], default: 'activity' },
    { id: 'HOLO_whiteboard', label: 'Tableau blanc', pos: [0.15, 4.0, -5.5], normal: [1, 0, 0], size: [3.6, 2.4], default: 'whiteboard' },
    { id: 'HOLO_clock', label: 'Horloge et cron', pos: [12.6, 6.3, -8.4], normal: [0, 0, 1], size: [1.6, 1.6], default: 'clock' },
  ],
  spawn: { user: { pos: [-15.8, 0, -10.5], yaw: 0 }, door: [-16.5, 0, -12.5] },
  // Passages étroits que la navmesh ne franchit pas seule (porte de la kitchenette).
  // Chaque passage relie deux points posés de part et d'autre de l'ouverture.
  passages: [
    { id: 'porte-cuisine', label: 'Porte de la kitchenette', from: [-6.4, 0, 7.4], to: [-5.9, 0, 10.9] },
  ],
  // Point visé par la caméra 2.5D par défaut.
  cameraTarget: [0, 0, 2],
  bounds: { min: [-19, 0, -15], max: [19.3, 7.9, 15.4] },
};
