import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import {
  getAllSourceFiles,
  formatViolation,
  parseSnippet,
  isSwallowedExceptionCatch,
  findCatchClauses,
  findUseEffectCalls,
  findNestedArrayIterations,
  findPassThroughWrappers,
  findMagicNumbersInCalculations,
  type ParsedSourceFile,
} from './astHelper';

/**
 * Rule 1: Swallowed Exceptions (Anti-Junior Pattern)
 * Flags catch blocks that are completely empty or only call console.log / console.warn
 * without rethrowing, returning an error result, or reporting to an error handler.
 */
export function findSwallowedExceptions(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const catchClauses = findCatchClauses(sourceFile);

  for (const info of catchClauses) {
    const check = isSwallowedExceptionCatch(info.node, sourceFile);
    if (check.isSwallowed) {
      violations.push(
        formatViolation(
          file,
          info.line,
          `Swallowed exception detected: ${check.reason} Exceptions must be re-thrown, returned as an error result, or reported to an error tracker.`
        )
      );
    }
  }

  return violations;
}

/**
 * Rule 2: Resource Leak / Teardown Hygiene (disposers)
 * In useEffect and useLayoutEffect blocks, every allocation must be paired with its release in the returned cleanup
 * (or in an effect-local function the cleanup names):
 *   addEventListener -> removeEventListener (same event) or abort() of its `signal`
 *   setInterval / setTimeout / requestAnimationFrame -> clearInterval / clearTimeout / cancelAnimationFrame
 *   new Resize/Intersection/MutationObserver -> .disconnect()
 *   x.subscribe(...) -> .unsubscribe() or calling / returning the disposer it handed back
 *   matchMedia(...).addListener -> .removeListener()
 *   window.x = / globalThis.x = -> delete window.x or writing it back
 * An effect that allocates and returns nothing reports every allocation; one that returns a cleanup reports each
 * allocation whose release is missing from it.
 */
export function findUncleanedEffectResources(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const effects = findUseEffectCalls(sourceFile);

  for (const effect of effects) {
    if (effect.resourceCalls.length > 0 && !effect.hasCleanupFunction) {
      const resourceNames = effect.resourceCalls.map((r) => `"${r.type}()"`).join(', ');
      violations.push(
        formatViolation(
          file,
          effect.line,
          `Resource leak in ${effect.hook}: calls ${resourceNames} without returning a cleanup function. Ensure subscriptions, timers, and listeners are properly torn down on unmount.`
        )
      );
      continue;
    }
    for (const r of effect.resourceCalls) {
      if (r.released) continue;
      violations.push(
        formatViolation(
          file,
          r.line,
          `Resource leak in ${effect.hook}: "${r.type}()" is allocated but the returned cleanup never calls ${r.release}.`
        )
      );
    }
  }

  return violations;
}

/**
 * Rule 3: Algorithmic Complexity / Quadratic O(N^2) Loops
 * Flags nested collection iterations where an array iteration method (.filter, .map, .forEach, .find)
 * invokes .includes() or .indexOf() on another array instead of using a Set or Map.
 */
export function findQuadraticArrayOperations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const nested = findNestedArrayIterations(sourceFile);

  for (const item of nested) {
    violations.push(
      formatViolation(
        file,
        item.line,
        `Algorithmic complexity violation: nested ".${item.innerMethod}()" call inside ".${item.outerMethod}()" loop creates quadratic O(N^2) complexity. Use a Set or Map for O(1) lookups instead.`
      )
    );
  }

  return violations;
}

/**
 * Rule 4: Effect-Driven State Sync (Unnecessary Rerenders)
 * Flags useEffect blocks that immediately call setState without any asynchronous boundary
 * or event listener. Derived state should be calculated during render, not synced via effects.
 */
export function findEffectDrivenStateSync(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const effects = findUseEffectCalls(sourceFile);

  // useLayoutEffect is exempt: measuring layout and committing it before paint is what that hook is for.
  for (const effect of effects) {
    if (effect.hook === 'useEffect' && effect.immediateStateSets.length > 0) {
      for (const stateSet of effect.immediateStateSets) {
        violations.push(
          formatViolation(
            file,
            stateSet.line,
            `Effect-driven state sync: immediate synchronous call to "${stateSet.setterName}()" inside useEffect causes redundant rerenders. Calculate derived state during render or lift state.`
          )
        );
      }
    }
  }

  return violations;
}

/**
 * Rule 5: Speculative Indirection / Thin Pass-Through Wrappers
 * Flags functions whose sole body is calling another function with the exact same parameters.
 */
export function findThinPassThroughWrappers(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const wrappers = findPassThroughWrappers(sourceFile);

  for (const w of wrappers) {
    violations.push(
      formatViolation(
        file,
        w.line,
        `Speculative indirection: function "${w.wrapperName}" is a thin pass-through wrapper directly calling "${w.targetName}" with identical arguments. Eliminate indirection and call the target directly.`
      )
    );
  }

  return violations;
}

/**
 * Rule 6: Magic Numbers in Calculations
 * Flags numeric literals used in arithmetic calculations (excluding 0, 1, 2, -1, 100).
 */
export function findMagicNumbers(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const numbers = findMagicNumbersInCalculations(sourceFile);

  for (const num of numbers) {
    violations.push(
      formatViolation(
        file,
        num.line,
        `Magic numeric literal "${num.rawText}" used in arithmetic calculation with "${num.operator}". Extract to a named domain constant.`
      )
    );
  }

  return violations;
}

describe('Craftsmanship & Senior Engineering Standards', () => {
  it('enforces robust exception handling: zero swallowed exceptions across the codebase', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findSwallowedExceptions(file.sourceFile, file));
    }

    expect(
      violations,
      `Swallowed exceptions detected. Handle, re-throw, or report all caught exceptions:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces resource teardown hygiene: zero uncleaned event listeners or timers in useEffect', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findUncleanedEffectResources(file.sourceFile, file));
    }

    expect(
      violations,
      `Uncleaned resource allocations detected in useEffect. Return a cleanup function:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces algorithmic complexity hygiene: zero quadratic O(N^2) nested array searches in iterations', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findQuadraticArrayOperations(file.sourceFile, file));
    }

    expect(
      violations,
      `Quadratic O(N^2) nested iterations detected. Replace inner array searches with Set.has() or Map.get():\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces rendering hygiene: zero effect-driven state synchronization (derive state during render)', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findEffectDrivenStateSync(file.sourceFile, file));
    }

    expect(
      violations,
      `Effect-driven state synchronization detected. Compute derived state during render instead of syncing in useEffect:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces concise design: zero speculative indirection or thin pass-through wrappers', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findThinPassThroughWrappers(file.sourceFile, file));
    }

    expect(
      violations,
      `Thin pass-through wrappers detected. Remove unnecessary indirection:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces domain clarity: zero magic numeric literals in calculations', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findMagicNumbers(file.sourceFile, file));
    }

    expect(
      violations,
      `Magic numbers in calculations detected. Extract to named domain constants:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  // ============================================================================
  // ADVERSARIAL & UNIT VERIFICATION (TEST-THE-TESTS)
  // ============================================================================
  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    describe('Rule 1: Swallowed Exceptions', () => {
      it('flags empty catch blocks and catch blocks that only log without handling', () => {
        const badSnippet = `
          function bad1() {
            try {
              riskyOperation();
            } catch (err) {}
          }
          function bad2() {
            try {
              riskyOperation();
            } catch (err) {
              console.log('Error caught:', err);
            }
          }
          function bad3() {
            try {
              riskyOperation();
            } catch (err) {
              console.warn(err);
            }
          }
        `;
        const sf = parseSnippet(badSnippet, 'src/badCatch.ts');
        const violations = findSwallowedExceptions(sf, 'src/badCatch.ts');
        expect(violations.length).toBe(3);
        expect(violations[0]).toContain('Empty catch block completely swallows exceptions');
        expect(violations[1]).toContain('Catch block only logs via console.log/console.warn');
        expect(violations[2]).toContain('Catch block only logs via console.log/console.warn');
      });

      it('permits catch blocks that rethrow, report to error tracker, or return error results', () => {
        const goodSnippet = `
          function good1() {
            try {
              riskyOperation();
            } catch (err) {
              throw new AppError('Operation failed', { cause: err });
            }
          }
          function good2() {
            try {
              riskyOperation();
            } catch (err) {
              reportError(err);
              return null;
            }
          }
          function good3() {
            try {
              riskyOperation();
            } catch (err) {
              console.error('Fatal failure', err);
            }
          }
          function good4() {
            try {
              riskyOperation();
            } catch (err) {
              setError((err as Error).message);
            }
          }
        `;
        const sf = parseSnippet(goodSnippet, 'src/goodCatch.ts');
        const violations = findSwallowedExceptions(sf, 'src/goodCatch.ts');
        expect(violations).toEqual([]);
      });
    });

    describe('Rule 2: Resource Leak / Teardown Hygiene', () => {
      it('flags useEffect allocating event listeners or timers without returning a cleanup function', () => {
        const badSnippet = `
          function Component() {
            useEffect(() => {
              window.addEventListener('resize', onResize);
            }, []);

            useEffect(() => {
              const id = setInterval(tick, 1000);
            }, []);

            useEffect(() => {
              setTimeout(loadData, 500);
            }, []);
          }
        `;
        const sf = parseSnippet(badSnippet, 'src/badEffect.tsx');
        const violations = findUncleanedEffectResources(sf, 'src/badEffect.tsx');
        expect(violations.length).toBe(3);
        expect(violations[0]).toContain('calls "addEventListener()" without returning a cleanup function');
        expect(violations[1]).toContain('calls "setInterval()" without returning a cleanup function');
        expect(violations[2]).toContain('calls "setTimeout()" without returning a cleanup function');
      });

      it('permits useEffect with proper teardown cleanup functions or pure effects', () => {
        const goodSnippet = `
          function Component() {
            useEffect(() => {
              window.addEventListener('resize', onResize);
              return () => {
                window.removeEventListener('resize', onResize);
              };
            }, []);

            useEffect(() => {
              const id = setInterval(tick, 1000);
              return () => clearInterval(id);
            }, []);

            useEffect(() => {
              const timer = setTimeout(loadData, 500);
              return () => clearTimeout(timer);
            }, []);

            useEffect(() => {
              console.info('Mounted');
            }, []);
          }
        `;
        const sf = parseSnippet(goodSnippet, 'src/goodEffect.tsx');
        const violations = findUncleanedEffectResources(sf, 'src/goodEffect.tsx');
        expect(violations).toEqual([]);
      });

      it('flags each allocation whose matching release is missing from the cleanup, in useEffect and useLayoutEffect', () => {
        const badSnippet = `
          function Component() {
            useLayoutEffect(() => {
              const frame = requestAnimationFrame(paint);
            }, []);
            useEffect(() => {
              const frame = requestAnimationFrame(paint);
              const id = setInterval(tick, 1000);
              return () => clearInterval(id);
            }, []);
            useLayoutEffect(() => {
              const ro = new ResizeObserver(measure);
              const io = new IntersectionObserver(onSeen);
              const mo = new MutationObserver(onMutate);
              ro.observe(el);
              return () => { ro.disconnect; };
            }, []);
            useEffect(() => {
              const unsub = store.subscribe(onChange);
              const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
              mql.addListener(onMotion);
              mql.addEventListener('change', onMotion);
              window.addEventListener('resize', onResize);
              window.__store = store;
              globalThis.appBus = bus;
              return () => { window.removeEventListener('scroll', onResize); };
            }, []);
          }
        `;
        const sf = parseSnippet(badSnippet, 'src/badDisposers.tsx');
        const violations = findUncleanedEffectResources(sf, 'src/badDisposers.tsx');
        expect(violations[0]).toContain('useLayoutEffect: calls "requestAnimationFrame()" without returning a cleanup');
        const missing = violations.slice(1).map((v) => v.replace(/^.*?"(\w+)\(\)".*$/, '$1'));
        expect(missing).toEqual([
          'requestAnimationFrame',
          'ResizeObserver',
          'IntersectionObserver',
          'MutationObserver',
          'subscribe',
          'addListener',
          'addEventListener',
          'addEventListener',
          'globalWrite',
          'globalWrite',
        ]);
      });

      it('permits allocations released in the cleanup, through local helpers, signals, or returned disposers', () => {
        const goodSnippet = `
          function Component() {
            useLayoutEffect(() => {
              if (!el) return;
              let frame = requestAnimationFrame(paint);
              const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
              ro?.observe(el);
              return () => { cancelAnimationFrame(frame); ro?.disconnect(); };
            }, []);
            useEffect(() => store.subscribe(onChange), []);
            useEffect(() => {
              return store.subscribe(onChange);
            }, []);
            useEffect(() => {
              const off = bus.subscribe(onChange);
              const sub = source$.subscribe(onNext);
              const mql = window.matchMedia('(min-width: 600px)');
              mql.addListener(onWidth);
              mql.addEventListener('change', onWidth);
              const ctrl = new AbortController();
              window.addEventListener('keydown', onKey, { signal: ctrl.signal });
              const prev = window.appBus;
              window.appBus = bus;
              const teardown = () => {
                off();
                sub.unsubscribe();
                mql.removeListener(onWidth);
                mql.removeEventListener('change', onWidth);
                ctrl.abort();
                window.appBus = prev;
              };
              return teardown;
            }, []);
            useEffect(() => {
              const mo = new MutationObserver(onMutate);
              const timer = setTimeout(load, 500);
              return () => stop();
              function stop() { mo.disconnect(); clearTimeout(timer); }
            }, []);
          }
        `;
        const sf = parseSnippet(goodSnippet, 'src/goodDisposers.tsx');
        expect(findUncleanedEffectResources(sf, 'src/goodDisposers.tsx')).toEqual([]);
      });
    });

    describe('Rule 3: Algorithmic Complexity / Quadratic O(N^2) Loops', () => {
      it('flags nested array search calls inside collection iteration loops', () => {
        const badSnippet = `
          function filterItems(users: User[], selectedIds: string[]) {
            const matched = users.filter(u => selectedIds.includes(u.id));
            const indexes = users.map(u => selectedIds.indexOf(u.id));
            const found = users.some(u => selectedIds.find(id => id === u.id));
            return { matched, indexes, found };
          }
        `;
        const sf = parseSnippet(badSnippet, 'src/badLoop.ts');
        const violations = findQuadraticArrayOperations(sf, 'src/badLoop.ts');
        expect(violations.length).toBe(3);
        expect(violations[0]).toContain('nested ".includes()" call inside ".filter()" loop creates quadratic O(N^2)');
        expect(violations[1]).toContain('nested ".indexOf()" call inside ".map()" loop creates quadratic O(N^2)');
        expect(violations[2]).toContain('nested ".find()" call inside ".some()" loop creates quadratic O(N^2)');
      });

      it('permits linear O(N) operations using Set.has() or non-nested transformations', () => {
        const goodSnippet = `
          function filterItems(users: User[], selectedIds: string[]) {
            const selectedSet = new Set(selectedIds);
            const matched = users.filter(u => selectedSet.has(u.id));
            const names = users.map(u => u.name);
            return { matched, names };
          }
        `;
        const sf = parseSnippet(goodSnippet, 'src/goodLoop.ts');
        const violations = findQuadraticArrayOperations(sf, 'src/goodLoop.ts');
        expect(violations).toEqual([]);
      });
    });

    describe('Rule 4: Effect-Driven State Sync', () => {
      it('flags immediate synchronous setState calls inside useEffect', () => {
        const badSnippet = `
          function Component({ items, filter }: Props) {
            const [filtered, setFiltered] = useState([]);
            const [selected, setSelected] = useState(null);

            useEffect(() => {
              setFiltered(items.filter(x => x.active));
            }, [items]);

            useEffect(() => {
              if (items.length > 0) {
                setSelected(items[0]);
              }
            }, [items]);
          }
        `;
        const sf = parseSnippet(badSnippet, 'src/badSync.tsx');
        const violations = findEffectDrivenStateSync(sf, 'src/badSync.tsx');
        expect(violations.length).toBe(2);
        expect(violations[0]).toContain('immediate synchronous call to "setFiltered()" inside useEffect');
        expect(violations[1]).toContain('immediate synchronous call to "setSelected()" inside useEffect');
      });

      it('permits setState inside async handlers, timeouts, or event callbacks', () => {
        const goodSnippet = `
          function Component({ id }: Props) {
            const [data, setData] = useState(null);

            useEffect(() => {
              let cancelled = false;
              async function load() {
                const res = await fetch(\`/api/\${id}\`);
                const json = await res.json();
                if (!cancelled) setData(json);
              }
              load();
              return () => { cancelled = true; };
            }, [id]);

            useEffect(() => {
              const handler = () => setData(null);
              window.addEventListener('reset', handler);
              return () => window.removeEventListener('reset', handler);
            }, []);
          }
        `;
        const sf = parseSnippet(goodSnippet, 'src/goodSync.tsx');
        const violations = findEffectDrivenStateSync(sf, 'src/goodSync.tsx');
        expect(violations).toEqual([]);
      });
    });

    describe('Rule 5: Speculative Indirection / Thin Pass-Through Wrappers', () => {
      it('flags functions whose sole implementation is calling another function with identical parameters', () => {
        const badSnippet = `
          function getUser(id: string) {
            return fetchUser(id);
          }
          const deleteItem = (id: string, cascade: boolean) => removeItem(id, cascade);
          class Service {
            execute(cmd: string) {
              return runCommand(cmd);
            }
          }
        `;
        const sf = parseSnippet(badSnippet, 'src/badWrapper.ts');
        const violations = findThinPassThroughWrappers(sf, 'src/badWrapper.ts');
        expect(violations.length).toBe(3);
        expect(violations[0]).toContain('function "getUser" is a thin pass-through wrapper directly calling "fetchUser"');
        expect(violations[1]).toContain('function "deleteItem" is a thin pass-through wrapper directly calling "removeItem"');
        expect(violations[2]).toContain('function "execute" is a thin pass-through wrapper directly calling "runCommand"');
      });

      it('permits functions with argument transformations, validation, or business logic', () => {
        const goodSnippet = `
          function getUser(id: string) {
            if (!id) throw new Error('ID required');
            return fetchUser(id);
          }
          const deleteItem = (id: string) => removeItem(id, true);
          const formatName = (user: User) => user.name.trim().toLowerCase();
          function factorial(n: number): number {
            if (n <= 1) return 1;
            return n * factorial(n - 1);
          }
        `;
        const sf = parseSnippet(goodSnippet, 'src/goodWrapper.ts');
        const violations = findThinPassThroughWrappers(sf, 'src/goodWrapper.ts');
        expect(violations).toEqual([]);
      });
    });

    describe('Rule 6: Magic Numbers in Calculations', () => {
      it('flags numeric literals in calculations and excludes 0, 1, 2, -1, 100', () => {
        const badSnippet = `
          function calc(price: number, days: number, items: number) {
            const tax = price * 1.08;
            const seconds = days * 86400;
            const portion = items / 12;
            const diff = price - 42;
          }
        `;
        const sf = parseSnippet(badSnippet, 'src/badNumbers.ts');
        const violations = findMagicNumbers(sf, 'src/badNumbers.ts');
        expect(violations.length).toBe(4);
        expect(violations[0]).toContain('Magic numeric literal "1.08"');
        expect(violations[1]).toContain('Magic numeric literal "86400"');
        expect(violations[2]).toContain('Magic numeric literal "12"');
        expect(violations[3]).toContain('Magic numeric literal "42"');
      });

      it('permits standard index/percentage offsets (0, 1, 2, -1, 100) and named constants', () => {
        const goodSnippet = `
          const SECONDS_PER_DAY = 86400;
          function calc(index: number, width: number, ratio: number) {
            const next = index + 1;
            const prev = index - 1;
            const half = width / 2;
            const double = width * 2;
            const pct = ratio * 100;
            const base = index + 0;
            const totalSeconds = ratio * SECONDS_PER_DAY;
          }
        `;
        const sf = parseSnippet(goodSnippet, 'src/goodNumbers.ts');
        const violations = findMagicNumbers(sf, 'src/goodNumbers.ts');
        expect(violations).toEqual([]);
      });
    });
  });
});
