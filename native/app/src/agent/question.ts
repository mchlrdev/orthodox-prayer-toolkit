/** The one question an agent's call has open in the app. */
import { signal, untracked } from "nsh";
import type { Answer, Question } from "../../../../packages/agent/src";

export const pendingQuestion = signal<{ question: Question; answer: (answer: Answer) => void } | null>(null);

/** The question that may not wait its turn: quitting or restarting met it. */
const urgent = signal<object | null>(null);

export const questionComesForward = (): void => untracked(() => urgent.set(pendingQuestion()));

export const questionIsUrgent = (): boolean => urgent() !== null && urgent() === pendingQuestion();

export function askUser(question: Question): Promise<Answer> {
  // Writes run one at a time, so a second question means the first is stale.
  withdrawQuestion();
  return new Promise((resolve) => {
    pendingQuestion.set({
      question,
      answer: (answer) => {
        pendingQuestion.set(null);
        resolve(answer);
      },
    });
  });
}

/** Close an open question as declined (Agent access is turned off). */
export function withdrawQuestion(): void {
  untracked(() => pendingQuestion())?.answer("no");
}
