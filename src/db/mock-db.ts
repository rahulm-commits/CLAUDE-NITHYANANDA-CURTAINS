import { getTableColumns, getTableName, type SQL } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

type Row = Record<string, unknown>;

interface ColMeta {
  jsKey: string;
  sqlName: string;
  tableName: string;
  hasDefault: boolean;
  defaultValue: unknown;
  isSerial: boolean;
  isPrimary: boolean;
  isUnique: boolean;
}

interface TableMeta {
  tableName: string;
  columns: Record<string, ColMeta>;
  bySqlName: Record<string, ColMeta>;
  uniqueSets: string[][];
}

const tableMetaCache = new Map<object, TableMeta>();

function getTableMeta(table: object): TableMeta {
  const cached = tableMetaCache.get(table);
  if (cached) return cached;

  const tableName = getTableName(table as Parameters<typeof getTableName>[0]);
  const cols = getTableColumns(table as Parameters<typeof getTableColumns>[0]);
  const columns: Record<string, ColMeta> = {};
  const bySqlName: Record<string, ColMeta> = {};
  const uniqueSets: string[][] = [];

  for (const [jsKey, col] of Object.entries(cols)) {
    const c = col as unknown as {
      name: string;
      hasDefault?: boolean;
      default?: unknown;
      dataType?: string;
      columnType?: string;
      primary?: boolean;
      isUnique?: boolean;
    };
    const isSerial = c.columnType === 'PgSerial' || (c.primary === true && c.hasDefault === true);
    const meta: ColMeta = {
      jsKey,
      sqlName: c.name,
      tableName,
      hasDefault: Boolean(c.hasDefault),
      defaultValue: c.default,
      isSerial,
      isPrimary: Boolean(c.primary),
      isUnique: Boolean(c.isUnique),
    };
    columns[jsKey] = meta;
    bySqlName[c.name] = meta;
    if (meta.isUnique || meta.isPrimary) {
      uniqueSets.push([jsKey]);
    }
  }

  if (tableName === 'role_permissions') {
    uniqueSets.push(['designation', 'moduleKey']);
  }
  if (tableName === 'material_catalogue') {
    uniqueSets.push(['category', 'normalizedName']);
  }

  const tm: TableMeta = { tableName, columns, bySqlName, uniqueSets };
  tableMetaCache.set(table, tm);
  return tm;
}

function getColMeta(col: unknown): ColMeta | null {
  if (!col || typeof col !== 'object') return null;
  const c = col as { table?: object; name?: string };
  if (!c.table || !c.name) return null;
  const tm = getTableMeta(c.table);
  return tm.bySqlName[c.name] || null;
}

type FlatToken =
  | { kind: 'str'; text: string }
  | { kind: 'col'; meta: ColMeta }
  | { kind: 'val'; value: unknown };

function flattenSQL(node: unknown, out: FlatToken[] = []): FlatToken[] {
  if (node === null || node === undefined) return out;
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    out.push({ kind: 'val', value: node });
    return out;
  }
  if (typeof node !== 'object') return out;

  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.queryChunks)) {
    for (const chunk of obj.queryChunks) {
      flattenSQL(chunk, out);
    }
    return out;
  }
  if (Array.isArray(obj.value)) {
    const text = obj.value.join('');
    if (text.length > 0) {
      out.push({ kind: 'str', text });
    }
    return out;
  }
  if (obj.table && typeof obj.name === 'string') {
    const meta = getColMeta(obj);
    if (meta) out.push({ kind: 'col', meta });
    return out;
  }
  if ('value' in obj && !Array.isArray(obj.value)) {
    out.push({ kind: 'val', value: obj.value });
    return out;
  }
  return out;
}

function stringifyTokens(tokens: FlatToken[]): string {
  return tokens
    .map((t) => {
      if (t.kind === 'str') return t.text;
      if (t.kind === 'col') return `${t.meta.tableName}.${t.meta.jsKey}`;
      return JSON.stringify(t.value);
    })
    .join('')
    .trim()
    .toLowerCase();
}

type ExprToken =
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'and' }
  | { type: 'or' }
  | { type: 'op'; op: '=' | '<>' | 'ilike' | 'is_null' | 'is_not_null' }
  | { type: 'bool'; value: boolean }
  | { type: 'lower_col'; meta: ColMeta }
  | { type: 'col'; meta: ColMeta }
  | { type: 'val'; value: unknown };

function tokenizeCondition(sqlNode: SQL): ExprToken[] {
  const flat = flattenSQL(sqlNode);
  const tokens: ExprToken[] = [];

  for (let i = 0; i < flat.length; i++) {
    const item = flat[i];
    if (item.kind === 'col') {
      tokens.push({ type: 'col', meta: item.meta });
      continue;
    }
    if (item.kind === 'val') {
      tokens.push({ type: 'val', value: item.value });
      continue;
    }

    const text = item.text;
    let pos = 0;
    while (pos < text.length) {
      if (/\s/.test(text[pos])) {
        pos++;
        continue;
      }
      if (text[pos] === '(') {
        tokens.push({ type: 'lparen' });
        pos++;
        continue;
      }
      if (text[pos] === ')') {
        tokens.push({ type: 'rparen' });
        pos++;
        continue;
      }
      if (text.startsWith('<>', pos)) {
        tokens.push({ type: 'op', op: '<>' });
        pos += 2;
        continue;
      }
      if (text[pos] === '=') {
        tokens.push({ type: 'op', op: '=' });
        pos++;
        continue;
      }
      const rest = text.slice(pos);
      const wordMatch = /^([a-zA-Z_]+)/.exec(rest);
      if (wordMatch) {
        const word = wordMatch[1].toLowerCase();
        pos += word.length;
        if (word === 'and') {
          tokens.push({ type: 'and' });
        } else if (word === 'or') {
          tokens.push({ type: 'or' });
        } else if (word === 'ilike') {
          tokens.push({ type: 'op', op: 'ilike' });
        } else if (word === 'true') {
          tokens.push({ type: 'bool', value: true });
        } else if (word === 'false') {
          tokens.push({ type: 'bool', value: false });
        } else if (word === 'lower') {
          // Handle lower(<col>) pattern across flat tokens
          if (
            text[pos] === '(' &&
            flat[i + 1]?.kind === 'col' &&
            flat[i + 2]?.kind === 'str' &&
            (flat[i + 2] as { kind: 'str'; text: string }).text.trimStart().startsWith(')')
          ) {
            const nextCol = (flat[i + 1] as { kind: 'col'; meta: ColMeta }).meta;
            tokens.push({ type: 'lower_col', meta: nextCol });
            const closeIdx = (flat[i + 2] as { kind: 'str'; text: string }).text.indexOf(')');
            flat[i + 2] = {
              kind: 'str',
              text: (flat[i + 2] as { kind: 'str'; text: string }).text.slice(closeIdx + 1),
            };
            i += 1;
            break;
          }
        } else if (word === 'is') {
          const afterIs = text.slice(pos).trimStart().toLowerCase();
          if (afterIs.startsWith('not null')) {
            tokens.push({ type: 'op', op: 'is_not_null' });
            const idx = text.toLowerCase().indexOf('null', pos);
            pos = idx + 4;
          } else if (afterIs.startsWith('null')) {
            tokens.push({ type: 'op', op: 'is_null' });
            const idx = text.toLowerCase().indexOf('null', pos);
            pos = idx + 4;
          }
        }
        continue;
      }
      pos++;
    }
  }

  return tokens;
}

function readRowCol(ctx: Record<string, Row | null>, meta: ColMeta): unknown {
  const row = ctx[meta.tableName];
  if (!row) return undefined;
  return row[meta.jsKey];
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return false;
}

function matchIlike(val: unknown, pattern: unknown): boolean {
  if (typeof val !== 'string' || typeof pattern !== 'string') return false;
  const escaped = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '.*')
    .replace(/_/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(val);
}

function evaluateCondition(sqlNode: SQL | undefined, ctx: Record<string, Row | null>): boolean {
  if (!sqlNode) return true;
  const tokens = tokenizeCondition(sqlNode);
  if (tokens.length === 0) return true;

  let idx = 0;

  const resolveOperand = (tok: ExprToken): unknown => {
    if (tok.type === 'col') return readRowCol(ctx, tok.meta);
    if (tok.type === 'lower_col') {
      const v = readRowCol(ctx, tok.meta);
      return typeof v === 'string' ? v.toLowerCase() : v;
    }
    if (tok.type === 'val') return tok.value;
    if (tok.type === 'bool') return tok.value;
    return undefined;
  };

  function parseOr(): boolean {
    let left = parseAnd();
    while (idx < tokens.length && tokens[idx].type === 'or') {
      idx++;
      const right = parseAnd();
      left = left || right;
    }
    return left;
  }

  function parseAnd(): boolean {
    let left = parsePrimary();
    while (idx < tokens.length && tokens[idx].type === 'and') {
      idx++;
      const right = parsePrimary();
      left = left && right;
    }
    return left;
  }

  function parsePrimary(): boolean {
    if (idx >= tokens.length) return true;
    const tok = tokens[idx];
    if (tok.type === 'lparen') {
      idx++;
      const inner = parseOr();
      if (idx < tokens.length && tokens[idx].type === 'rparen') {
        idx++;
      }
      return inner;
    }
    if (tok.type === 'bool') {
      idx++;
      return tok.value;
    }
    if (tok.type === 'col' || tok.type === 'lower_col' || tok.type === 'val') {
      const leftVal = resolveOperand(tok);
      idx++;
      const opTok = tokens[idx];
      if (!opTok || opTok.type !== 'op') {
        return Boolean(leftVal);
      }
      idx++;
      if (opTok.op === 'is_null') {
        return leftVal === null || leftVal === undefined;
      }
      if (opTok.op === 'is_not_null') {
        return leftVal !== null && leftVal !== undefined;
      }
      const rightTok = tokens[idx];
      if (!rightTok) return false;
      idx++;
      const rightVal = resolveOperand(rightTok);
      if (opTok.op === '=') return valuesEqual(leftVal, rightVal);
      if (opTok.op === '<>') return !valuesEqual(leftVal, rightVal);
      if (opTok.op === 'ilike') return matchIlike(leftVal, rightVal);
    }
    idx++;
    return true;
  }

  return parseOr();
}

function evaluateAggregate(sqlNode: SQL, rowsCtx: Array<Record<string, Row | null>>): unknown {
  const flat = flattenSQL(sqlNode);
  const sig = stringifyTokens(flat);

  if (sig.startsWith('count(')) {
    return rowsCtx.length;
  }

  if (sig.includes('sum(')) {
    if (sig.includes('greatest(') && sig.includes('totalordervalueinr') && sig.includes('totalpaidinr')) {
      return rowsCtx.reduce((acc, ctx) => {
        const orderRow = ctx.orders;
        const val = Number(orderRow?.totalOrderValueInr ?? 0);
        const paid = Number(orderRow?.totalPaidInr ?? 0);
        return acc + Math.max(0, val - paid);
      }, 0);
    }

    if (sig.includes('case when') && sig.includes('paymenttype') && sig.includes('advance')) {
      return rowsCtx.reduce((acc, ctx) => {
        const pRow = ctx.payments;
        if (pRow?.paymentType === 'advance') {
          return acc + Number(pRow.amountInr ?? 0);
        }
        return acc;
      }, 0);
    }

    const colToken = flat.find((t): t is { kind: 'col'; meta: ColMeta } => t.kind === 'col');
    if (colToken) {
      return rowsCtx.reduce((acc, ctx) => acc + Number(readRowCol(ctx, colToken.meta) ?? 0), 0);
    }
  }

  return 0;
}

function isAggregateExpr(expr: unknown): boolean {
  if (!expr || typeof expr !== 'object') return false;
  if (getColMeta(expr)) return false;
  const sig = stringifyTokens(flattenSQL(expr));
  return sig.includes('count(') || sig.includes('sum(');
}

export function createMockDb(): ReturnType<typeof drizzle<typeof schema>> {
  const tables = new Map<string, Row[]>();
  const sequences = new Map<string, number>();

  const getRows = (tableName: string): Row[] => {
    let list = tables.get(tableName);
    if (!list) {
      list = [];
      tables.set(tableName, list);
    }
    return list;
  };

  const nextId = (tableName: string): number => {
    const next = (sequences.get(tableName) ?? 0) + 1;
    sequences.set(tableName, next);
    return next;
  };

  const buildRowWithDefaults = (meta: TableMeta, input: Row): Row => {
    const now = new Date();
    const row: Row = {};
    for (const [jsKey, col] of Object.entries(meta.columns)) {
      if (input[jsKey] !== undefined) {
        row[jsKey] = input[jsKey];
      } else if (col.isSerial) {
        row[jsKey] = nextId(meta.tableName);
      } else if (col.hasDefault) {
        if (col.defaultValue !== undefined) {
          row[jsKey] = col.defaultValue;
        } else if (jsKey === 'createdAt' || jsKey === 'updatedAt') {
          row[jsKey] = now;
        } else {
          row[jsKey] = null;
        }
      } else {
        row[jsKey] = null;
      }
    }
    return row;
  };

  const findConflictRow = (meta: TableMeta, rows: Row[], candidate: Row, target?: unknown): Row | undefined => {
    const targetKeys: string[] = [];
    if (Array.isArray(target)) {
      for (const t of target) {
        const cm = getColMeta(t);
        if (cm) targetKeys.push(cm.jsKey);
      }
    } else if (target) {
      const cm = getColMeta(target);
      if (cm) targetKeys.push(cm.jsKey);
    }

    const keySets = targetKeys.length > 0 ? [targetKeys] : meta.uniqueSets;
    for (const keys of keySets) {
      if (keys.every((k) => candidate[k] !== null && candidate[k] !== undefined)) {
        const match = rows.find((r) => keys.every((k) => valuesEqual(r[k], candidate[k])));
        if (match) return match;
      }
    }
    return undefined;
  };

  const api = {
    select(fields?: Record<string, unknown>) {
      const state: {
        fromTable?: object;
        joins: Array<{ type: 'inner' | 'left'; table: object; on: SQL }>;
        whereCond?: SQL;
        groupByCols: ColMeta[];
        orderBySpecs: Array<{ meta: ColMeta; dir: 'asc' | 'desc' }>;
        limitCount?: number;
      } = {
        joins: [],
        groupByCols: [],
        orderBySpecs: [],
      };

      const execute = async () => {
        if (!state.fromTable) return [];
        const baseMeta = getTableMeta(state.fromTable);
        let contexts: Array<Record<string, Row | null>> = getRows(baseMeta.tableName).map((r) => ({
          [baseMeta.tableName]: r,
        }));

        for (const join of state.joins) {
          const joinMeta = getTableMeta(join.table);
          const joinRows = getRows(joinMeta.tableName);
          const nextContexts: Array<Record<string, Row | null>> = [];

          for (const ctx of contexts) {
            let matchedAny = false;
            for (const jr of joinRows) {
              const candidate = { ...ctx, [joinMeta.tableName]: jr };
              if (evaluateCondition(join.on, candidate)) {
                nextContexts.push(candidate);
                matchedAny = true;
              }
            }
            if (!matchedAny && join.type === 'left') {
              nextContexts.push({ ...ctx, [joinMeta.tableName]: null });
            }
          }
          contexts = nextContexts;
        }

        if (state.whereCond) {
          contexts = contexts.filter((ctx) => evaluateCondition(state.whereCond, ctx));
        }

        const projectRow = (
          groupContexts: Array<Record<string, Row | null>>,
          representative: Record<string, Row | null>
        ): Row => {
          if (!fields) {
            const baseRow = representative[baseMeta.tableName] || {};
            return { ...baseRow };
          }
          const out: Row = {};
          for (const [alias, expr] of Object.entries(fields)) {
            const cm = getColMeta(expr);
            if (cm) {
              const val = readRowCol(representative, cm);
              out[alias] = val === undefined ? null : val;
            } else if (expr && typeof expr === 'object') {
              out[alias] = evaluateAggregate(expr as SQL, groupContexts);
            } else {
              out[alias] = expr;
            }
          }
          return out;
        };

        const hasAggregates =
          fields !== undefined && Object.values(fields).some((expr) => isAggregateExpr(expr));

        let resultRows: Row[];
        if (state.groupByCols.length > 0) {
          const groups = new Map<string, Array<Record<string, Row | null>>>();
          for (const ctx of contexts) {
            const key = JSON.stringify(state.groupByCols.map((c) => readRowCol(ctx, c)));
            const arr = groups.get(key) || [];
            arr.push(ctx);
            groups.set(key, arr);
          }
          resultRows = Array.from(groups.values()).map((grp) => projectRow(grp, grp[0]));
        } else if (hasAggregates) {
          resultRows = [projectRow(contexts, contexts[0] || {})];
        } else {
          if (state.orderBySpecs.length > 0) {
            contexts.sort((a, b) => {
              for (const spec of state.orderBySpecs) {
                const va = readRowCol(a, spec.meta);
                const vb = readRowCol(b, spec.meta);
                const cmp = compareValues(va, vb);
                if (cmp !== 0) return spec.dir === 'desc' ? -cmp : cmp;
              }
              return 0;
            });
          }
          if (typeof state.limitCount === 'number') {
            contexts = contexts.slice(0, state.limitCount);
          }
          resultRows = contexts.map((ctx) => projectRow([ctx], ctx));
          return resultRows;
        }

        if (typeof state.limitCount === 'number') {
          resultRows = resultRows.slice(0, state.limitCount);
        }
        return resultRows;
      };

      const builder = {
        from(table: object) {
          state.fromTable = table;
          return builder;
        },
        innerJoin(table: object, on: SQL) {
          state.joins.push({ type: 'inner', table, on });
          return builder;
        },
        leftJoin(table: object, on: SQL) {
          state.joins.push({ type: 'left', table, on });
          return builder;
        },
        where(cond: SQL) {
          state.whereCond = cond;
          return builder;
        },
        groupBy(...cols: unknown[]) {
          for (const col of cols) {
            const cm = getColMeta(col);
            if (cm) state.groupByCols.push(cm);
          }
          return builder;
        },
        orderBy(...cols: unknown[]) {
          for (const item of cols) {
            const directMeta = getColMeta(item);
            if (directMeta) {
              state.orderBySpecs.push({ meta: directMeta, dir: 'asc' });
              continue;
            }
            const flat = flattenSQL(item);
            const colTok = flat.find((t): t is { kind: 'col'; meta: ColMeta } => t.kind === 'col');
            if (colTok) {
              const isDesc = flat.some(
                (t) => t.kind === 'str' && t.text.toLowerCase().includes('desc')
              );
              state.orderBySpecs.push({ meta: colTok.meta, dir: isDesc ? 'desc' : 'asc' });
            }
          }
          return builder;
        },
        limit(n: number) {
          state.limitCount = n;
          return builder;
        },
        then<TResult1 = Row[], TResult2 = never>(
          onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) {
          return execute().then(onfulfilled, onrejected);
        },
      };

      return builder;
    },

    insert(table: object) {
      const meta = getTableMeta(table);
      let inputRows: Row[] = [];
      let conflictMode: 'none' | 'nothing' | 'update' = 'none';
      let conflictTarget: unknown;
      let conflictSet: Row | undefined;

      const execute = async () => {
        const rows = getRows(meta.tableName);
        const affected: Row[] = [];

        for (const item of inputRows) {
          const candidate = buildRowWithDefaults(meta, item);
          const existing = findConflictRow(meta, rows, candidate, conflictTarget);
          if (existing) {
            if (conflictMode === 'nothing') {
              continue;
            }
            if (conflictMode === 'update' && conflictSet) {
              for (const [k, v] of Object.entries(conflictSet)) {
                if (v !== undefined) existing[k] = v;
              }
              affected.push({ ...existing });
              continue;
            }
            throw new Error(`Duplicate key value violates unique constraint on ${meta.tableName}`);
          }
          rows.push(candidate);
          affected.push({ ...candidate });
        }

        return affected;
      };

      const builder = {
        values(vals: Row | Row[]) {
          inputRows = Array.isArray(vals) ? vals : [vals];
          return builder;
        },
        onConflictDoNothing(opts?: { target?: unknown }) {
          conflictMode = 'nothing';
          conflictTarget = opts?.target;
          return builder;
        },
        onConflictDoUpdate(opts: { target?: unknown; set: Row }) {
          conflictMode = 'update';
          conflictTarget = opts.target;
          conflictSet = opts.set;
          return builder;
        },
        returning() {
          return builder;
        },
        then<TResult1 = Row[], TResult2 = never>(
          onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) {
          return execute().then(onfulfilled, onrejected);
        },
      };

      return builder;
    },

    update(table: object) {
      const meta = getTableMeta(table);
      let patch: Row = {};
      let whereCond: SQL | undefined;

      const execute = async () => {
        const rows = getRows(meta.tableName);
        const updated: Row[] = [];
        for (const row of rows) {
          if (evaluateCondition(whereCond, { [meta.tableName]: row })) {
            for (const [k, v] of Object.entries(patch)) {
              if (v !== undefined) row[k] = v;
            }
            updated.push({ ...row });
          }
        }
        return updated;
      };

      const builder = {
        set(vals: Row) {
          patch = vals;
          return builder;
        },
        where(cond: SQL) {
          whereCond = cond;
          return builder;
        },
        returning() {
          return builder;
        },
        then<TResult1 = Row[], TResult2 = never>(
          onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) {
          return execute().then(onfulfilled, onrejected);
        },
      };

      return builder;
    },

    delete(table: object) {
      const meta = getTableMeta(table);
      let whereCond: SQL | undefined;

      const execute = async () => {
        const rows = getRows(meta.tableName);
        const deleted: Row[] = [];
        for (let i = rows.length - 1; i >= 0; i--) {
          if (evaluateCondition(whereCond, { [meta.tableName]: rows[i] })) {
            deleted.push({ ...rows[i] });
            rows.splice(i, 1);
          }
        }
        return deleted.reverse();
      };

      const builder = {
        where(cond: SQL) {
          whereCond = cond;
          return builder;
        },
        returning() {
          return builder;
        },
        then<TResult1 = Row[], TResult2 = never>(
          onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) {
          return execute().then(onfulfilled, onrejected);
        },
      };

      return builder;
    },
  };

  return api as unknown as ReturnType<typeof drizzle<typeof schema>>;
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}
