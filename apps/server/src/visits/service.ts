import type {
  Clock,
  StampsSwitchCandidate,
  StampsVisitOutput,
  VisitSummary,
} from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { EventHub } from '../realtime/hub';

export interface VisitFix {
  lat: number;
  lng: number;
  accuracy: number;
  spoofed: boolean;
}

export interface VisitServiceDeps {
  h: DbHandle;
  hub: EventHub;
  clock: Clock;
}

export class VisitService {
  readonly deps: VisitServiceDeps;

  constructor(deps: VisitServiceDeps) {
    this.deps = deps;
  }

  onFix(
    userId: string,
    fix: VisitFix,
    navPlaceId: string | null,
    now: number,
  ): VisitSummary | null {
    void userId;
    void fix;
    void navPlaceId;
    void now;
    throw new Error('not implemented: VisitService.onFix');
  }

  tickAll(now: number): void {
    void now;
    throw new Error('not implemented: VisitService.tickAll');
  }

  current(userId: string, now: number): VisitSummary | null {
    void userId;
    void now;
    throw new Error('not implemented: VisitService.current');
  }

  visit(userId: string, visitId: string, now: number): StampsVisitOutput {
    void userId;
    void visitId;
    void now;
    throw new Error('not implemented: VisitService.visit');
  }

  press(userId: string, visitId: string, now: number): VisitSummary {
    void userId;
    void visitId;
    void now;
    throw new Error('not implemented: VisitService.press');
  }

  skip(userId: string, visitId: string, now: number): VisitSummary {
    void userId;
    void visitId;
    void now;
    throw new Error('not implemented: VisitService.skip');
  }

  switchCandidates(userId: string, visitId: string, now: number): StampsSwitchCandidate[] {
    void userId;
    void visitId;
    void now;
    throw new Error('not implemented: VisitService.switchCandidates');
  }

  switchPlace(userId: string, visitId: string, placeId: string, now: number): VisitSummary {
    void userId;
    void visitId;
    void placeId;
    void now;
    throw new Error('not implemented: VisitService.switchPlace');
  }

  comment(
    userId: string,
    visitId: string,
    text: string,
    now: number,
  ): { bites: number; xp: number } {
    void userId;
    void visitId;
    void text;
    void now;
    throw new Error('not implemented: VisitService.comment');
  }

  notifyWhenCounted(userId: string, visitId: string): void {
    void userId;
    void visitId;
    throw new Error('not implemented: VisitService.notifyWhenCounted');
  }

  recover(now: number): void {
    void now;
    throw new Error('not implemented: VisitService.recover');
  }

  forget(userId: string): void {
    void userId;
    throw new Error('not implemented: VisitService.forget');
  }
}
