import { create } from "zustand";
import type { Asked } from "./addStore";

/** What gets written: something new, or an entry once more. */
export type Work = { asked: Asked } | { again: number };

export interface Choice {
  model: string;
  speakers: boolean;
}

/** Started, but not yet handed to the backend. */
export interface Order {
  id: number;
  work: Work;
  options: Choice;
  /** Models still to be loaded, the next one first. */
  needs: string[];
  /** A backend error code or text, or "load". */
  error: string | null;
}

export interface Deps {
  speakerModel: string;
  isLoaded: (model: string) => Promise<boolean>;
  /** Resolves when loading has ended, however it ended. */
  load: (model: string) => Promise<void>;
  stopLoading: (model: string) => void;
  /** Returns what is left to do if not all of it worked. */
  deliver: (
    work: Work,
    options: Choice,
    waited: boolean,
  ) => Promise<{ error: string; rest: Work } | null>;
  /** Asks again, so that a recording is never lost. */
  giveBack: (asked: Asked) => void;
}

interface OrdersStore {
  orders: Order[];
  start: (work: Work, options: Choice) => void;
  cancel: (id: number) => void;
  retry: (id: number) => void;
}

export const holdsRecording = (orders: Order[]) =>
  orders.some(({ work }) => "asked" in work && work.asked.recording !== null);

export const createOrders = (deps: Deps) =>
  create<OrdersStore>()((set, get) => {
    let last = 0;
    const find = (id: number) => get().orders.find((order) => order.id === id);
    const change = (id: number, patch: Partial<Order>) =>
      set(({ orders }) => ({
        orders: orders.map((order) =>
          order.id === id ? { ...order, ...patch } : order,
        ),
      }));
    const drop = (id: number) =>
      set(({ orders }) => ({
        orders: orders.filter((order) => order.id !== id),
      }));

    const run = async (id: number) => {
      const { options, work } = find(id)!;
      const needed = [
        options.model,
        ...(options.speakers ? [deps.speakerModel] : []),
      ];
      let waited = false;
      try {
        const loaded = await Promise.all(needed.map(deps.isLoaded));
        const missing = needed.filter((_, index) => !loaded[index]);
        while (missing.length > 0) {
          if (!find(id)) return;
          waited = true;
          change(id, { needs: [...missing] });
          await deps.load(missing[0]);
          if (!find(id)) return;
          if (!(await deps.isLoaded(missing[0]))) {
            change(id, { error: "load" });
            return;
          }
          missing.shift();
        }
        if (!find(id)) return;
        change(id, { needs: [] });
        const left = await deps.deliver(work, options, waited);
        if (left) change(id, { error: left.error, work: left.rest });
        else drop(id);
      } catch (error) {
        change(id, { error: String(error) });
      }
    };

    return {
      orders: [],

      start: (work, options) => {
        const id = ++last;
        set(({ orders }) => ({
          orders: [...orders, { id, work, options, needs: [], error: null }],
        }));
        void run(id);
      },

      cancel: (id) => {
        const order = find(id);
        if (!order) return;
        drop(id);
        const stillNeeded = new Set(get().orders.flatMap(({ needs }) => needs));
        const [loading] = order.needs;
        if (loading && !order.error && !stillNeeded.has(loading)) {
          deps.stopLoading(loading);
        }
        if ("asked" in order.work && order.work.asked.recording !== null) {
          deps.giveBack(order.work.asked);
        }
      },

      retry: (id) => {
        if (!find(id)?.error) return;
        change(id, { error: null, needs: [] });
        void run(id);
      },
    };
  });
