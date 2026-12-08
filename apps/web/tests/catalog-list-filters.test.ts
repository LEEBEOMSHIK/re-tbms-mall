import assert from 'node:assert/strict';
import test from 'node:test';
import type {ProductDraft} from '../src/lib/catalog.ts';
import {catalogListCategoryFilter, matchesCatalogListFilters, productPublicationState} from '../src/lib/catalog-list-filters.ts';

const product = {
  id: 'sample', name: '오트밀 라운드 니트', internal_name: 'TOP-KNIT-000001',
  category_id: 'knit', category: 'knit', seasons: [], description: '', version: 1,
  publication_status: 'published', publication_visible: true,
} satisfies ProductDraft;

test('search matches a product name or internal name and combines with publication state', () => {
  assert.ok(matchesCatalogListFilters(product, '  라운드 니트  ', ''));
  assert.ok(matchesCatalogListFilters(product, 'knit-000001', 'published'));
  assert.ok(!matchesCatalogListFilters(product, 'keyring', 'published'));
  assert.ok(!matchesCatalogListFilters(product, '니트', 'paused'));
  assert.ok(matchesCatalogListFilters(product, '   ', ''));
});

test('publication filters preserve the same states shown on product rows', () => {
  const excluded = {...product, publication_visible: false};
  assert.equal(productPublicationState(excluded), 'excluded');
  assert.ok(!matchesCatalogListFilters(excluded, '', 'published'));
  assert.ok(matchesCatalogListFilters(excluded, '', 'excluded'));
  assert.equal(productPublicationState({...product, publication_status: 'paused'}), 'paused');
  assert.equal(productPublicationState({...product, publication_status: 'draft'}), 'draft');
  assert.equal(productPublicationState({...product, publication_status: undefined}), 'unknown');
});

test('a sole root covering the entire scope does not duplicate the all option', () => {
  const categories = [
    {id: 'kit-root', name: 'DIY 키트'},
    {id: 'kit-detail', name: 'DIY 키트', parent_id: 'kit-root'},
  ];
  assert.deepEqual(catalogListCategoryFilter(false, categories, 'kit-detail'), {options: [], value: ''});
  assert.deepEqual(catalogListCategoryFilter(true, categories.slice(0, 1), 'kit-root'), {options: [], value: ''});
  const inside = catalogListCategoryFilter(true, categories, 'kit-detail');
  assert.equal(inside.value, 'kit-detail');
  assert.deepEqual(inside.options.map(item => item.label), ['전체 세부 카테고리', 'DIY 키트']);
  assert.equal(catalogListCategoryFilter(true, categories, 'kit-root').value, '');
  assert.equal(catalogListCategoryFilter(true, categories, 'unrelated').value, '');
});

test('roots with distinct subsets remain available within a multi-root sales scope', () => {
  const categories = [
    {id: 'tops', name: '상의'},
    {id: 'tshirt', name: '티셔츠', parent_id: 'tops'},
    {id: 'bottoms', name: '하의'},
  ];
  const filter = catalogListCategoryFilter(true, categories, 'tops');
  assert.equal(filter.value, 'tops');
  assert.deepEqual(filter.options.map(item => item.label), ['전체 세부 카테고리', '상의 전체', '상의 > 티셔츠', '하의']);
});
