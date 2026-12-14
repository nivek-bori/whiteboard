import { expect, it } from 'vitest';
import type { Board } from '../../src/shared/board';
import { localGraph } from '../../src/shared/local-graph';
import { followText } from '../../src/shared/text-anchor';
const ids = ['a','b','c','d','outside'];
const board:Board = {schemaVersion:1, boxes:Object.fromEntries(ids.map(id=>[id,{text:id,x:0,y:0}])),
  arrows:{ab:{from:'a',to:'b'},bc:{from:'b',to:'c'},cd:{from:'c',to:'d'},de:{from:'d',to:'outside'}},
  trees:{tree:{x:0,y:0,members:ids.slice(0,4)}}};
it('walks exactly one hop inside a tree; selecting an edge starts at both ends',()=>{
  expect(Object.keys(localGraph(board,['b'])!.arrows)).toEqual(['ab','bc']);
  expect(Object.keys(localGraph(board,['bc'])!.arrows)).toEqual(['ab','bc','cd']);
  expect(Object.keys(localGraph(board,['a','d'])!.arrows)).toEqual(['ab','cd']);
  expect(localGraph(board,['outside','de'])).toBeNull();
  expect(localGraph(board,[])).toBeNull();
});
const a = {kind:'text' as const,boxId:'b',start:4,end:7,quote:'dog'};
it('moves quote after preceding insert and excludes insertions at either boundary',()=>{
  expect(followText(a,'the dog','the old dog')).toMatchObject({start:8,end:11,quote:'dog'});
  expect(followText(a,'the dog','the dog!')).toEqual(a);
  expect(followText(a,'the dog','the dogs')).toEqual(a);
});
it('maps replacements, deletions and offline ambiguity',()=>{
  expect(followText(a,'the dog','the cat')).toMatchObject({start:4,end:7,quote:'cat'});
  expect(followText(a,'the dog','the ')).toMatchObject({start:4,end:4,quote:''});
  expect(followText(a,undefined,'my dog')).toMatchObject({start:3,end:6});
  expect(followText(a,undefined,'dog vs dog')).toMatchObject({quote:''});
});
