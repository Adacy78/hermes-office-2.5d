import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// Pas de StrictMode : son double montage en développement recrée les étiquettes HTML 3D (drei <Html>)
// et la connexion au Bridge, ce qui pollue la console sans rien apporter ici.
createRoot(document.getElementById('root')!).render(<App />);

// En développement uniquement : accès à l'état pour le débogage et les tests de bout en bout.
if (import.meta.env.DEV) {
  void import('./state/store').then(({ useOffice }) => {
    (window as unknown as { __office: typeof useOffice }).__office = useOffice;
  });
}
