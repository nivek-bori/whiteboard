import { expect, it } from 'vitest';
import type { Board } from '../../src/shared/board';
import { localGraph } from '../../src/shared/local-graph';
const ids = ['a','b','c','d','outside'];
const board:Board = {schemaVersion:1, boxes:Object.fromEntries(ids.map(id=>[id,{text:id,x:0,y:0}])),
  arrows:{ab:{from:'a',to:'b'},bc:{from:'b',to:'c'},cd:{from:'c',to:'d'},de:{from:'d',to:'outside'}},
  trees:{tree:{x:0,y:0,members:ids.slice(0,4)}}};
it('walks exactly one hop regardless of legacy group metadata; selecting an edge starts at both ends',()=>{
  expect(Object.keys(localGraph(board,['b'])!.arrows)).toEqual(['ab','bc']);
  expect(Object.keys(localGraph(board,['bc'])!.arrows)).toEqual(['ab','bc','cd']);
  expect(Object.keys(localGraph(board,['a','d'])!.arrows)).toEqual(['ab','cd','de']);
  expect(Object.keys(localGraph(board,['outside'])!.arrows)).toEqual(['de']);
  expect(Object.keys(localGraph(board,['de'])!.arrows)).toEqual(['cd','de']);
  expect(localGraph(board,[])).toBeNull();
});

it('includes an arrow between legacy groups without projecting their metadata', () => {
  const source: Board = { ...board, trees: { ...board.trees, separate: { x: 30, y: 50, members: ['outside'] } } };
  const local = localGraph(source, ['de'])!;
  expect(local.arrows.de).toEqual(board.arrows.de);
  expect(local.trees).toBeUndefined();
});
