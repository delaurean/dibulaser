// Formato vectorial de un dibujo. Coordenadas normalizadas 0..1 sobre un lienzo cuadrado.

/** [x, y, t] — x/y en 0..1, t en ms desde el primer toque del dibujo */
export type Point = [number, number, number];

export type Stroke = {
  /** color hex #rrggbb */
  color: string;
  /** grosor relativo al ancho del lienzo (0..1) */
  size: number;
  points: Point[];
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
