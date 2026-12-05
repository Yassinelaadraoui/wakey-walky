import { mulberry32 } from '../shared/rng';

/** Fallback dismiss method when the pedometer is unavailable or permission is denied. */
export interface MathProblem {
  prompt: string;
  answer: number;
}

/** Three-term problem like "17 × 4 + 23", hard enough to need a functioning brain. */
export function generateMathProblem(seed: number): MathProblem {
  const rng = mulberry32(seed);
  const int = (min: number, max: number) => min + Math.floor(rng() * (max - min + 1));
  const a = int(12, 49);
  const b = int(3, 9);
  const c = int(10, 99);
  const add = rng() < 0.5;
  return {
    prompt: `${a} × ${b} ${add ? '+' : '−'} ${c}`,
    answer: add ? a * b + c : a * b - c,
  };
}

export const MATH_PROBLEMS_TO_SOLVE = 3;

export function checkAnswer(problem: MathProblem, input: string): boolean {
  const n = Number(input.trim().replace('−', '-'));
  return Number.isFinite(n) && n === problem.answer;
}
