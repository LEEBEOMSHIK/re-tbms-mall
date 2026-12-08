import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyCompany, parseInformationList, parseInformationState, parsePublishedInformation } from '../src/lib/shop-information.ts';

const time = '2026-12-02T01:02:03Z';

test('published data and absence are separate from drafts', () => {
  assert.deepEqual(parsePublishedInformation('company',{content:null,published_at:null}),{content:null,published_at:null});
  const publicData = parsePublishedInformation('shipping',{content:{body:'배송\n안내'},published_at:time});
  assert.equal(publicData.content?.body,'배송\n안내');
  assert.throws(()=>parsePublishedInformation('returns',{content:{body:'공개'},published_at:time,draft:{body:'내부'}}));
  assert.throws(()=>parsePublishedInformation('company',{content:{...emptyCompany(),phone:123},published_at:time}));
  assert.throws(()=>parsePublishedInformation('terms',{content:null,published_at:time}));
});

test('admin versions remain consistent and all five entries are present once', () => {
  const current = {key:'terms',revision:2,draft:{body:'초안'},published:{body:'공개'},published_at:time,published_revision:1};
  assert.equal(parseInformationState('terms',current).draft.body,'초안');
  assert.throws(()=>parseInformationState('terms',{...current,published_revision:3}));
  assert.throws(()=>parseInformationState('privacy',current));
  assert.throws(()=>parseInformationList({items:[current,current]}));
});
