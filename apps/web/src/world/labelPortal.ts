// Calque DOM stable pour les étiquettes HTML des agents (drei <Html portal>).
// Sans lui, drei change de conteneur au démarrage et recrée chaque étiquette (erreurs React en console).
import type { RefObject } from 'react';

export const labelPortal: RefObject<HTMLDivElement | null> = { current: null };
