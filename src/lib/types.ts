// Formato vectorial de un dibujo. Coordenadas normalizadas 0..1 sobre un lienzo cuadrado.

/** [x, y, t] — x/y en 0..1, t en ms desde el primer toque del dibujo */
export type Point = [number, number, number];

export type Stroke = {
  /** color hex #rrggbb (en un trazo arcoíris, el color del inicio) */
  color: string;
  /** grosor relativo al ancho del lienzo (0..1) */
  size: number;
  points: Point[];
  /**
   * Trazo arcoíris: el tono (grados) en cada punto = h0 + k × distancia recorrida
   * desde el inicio del trazo (en anchos de lienzo). Solo cambia si el pincel se mueve.
   */
  rainbow?: { h0: number; k: number };
};

export type Status = "visible" | "hidden";

export type DrawingMeta = {
  id: string;
  event: string;
  name: string;
  createdAt: number;
  status: Status;
  strokeCount: number;
  pointCount: number;
};

export type Drawing = {
  id: string;
  event: string;
  name: string;
  createdAt: number;
  strokes: Stroke[];
};

export const DEFAULT_EVENT = "main";

/** Ajustes del player que se cambian desde el admin (uno por evento). */
export type PlayerSettings = {
  /** velocidad de la animación: 0 = sale el dibujo terminado, 1 = normal, 0.5 = más lento, 2 = doble */
  speed: number;
  /** mostrar el nombre debajo del dibujo */
  names: boolean;
  /** cuándo se cambiaron por última vez (ms) */
  updatedAt: number;
};

export const DEFAULT_SETTINGS: PlayerSettings = { speed: 1, names: true, updatedAt: 0 };
export const SPEED_MAX = 4;
