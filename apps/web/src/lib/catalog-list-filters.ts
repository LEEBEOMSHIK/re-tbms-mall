import type {ProductDraft} from './catalog.ts';
import type {ManagedCategory} from './category-scope.ts';

export const productPublicationLabels = {
  published: '게시 중',
  draft: '준비 중',
  paused: '게시 중지',
  excluded: '고객 화면 제외',
  unknown: '상태 확인 필요',
} as const;

export type PublicationFilter = '' | keyof typeof productPublicationLabels;

export function productPublicationState(product: ProductDraft): keyof typeof productPublicationLabels {
  if (product.publication_status === 'published' && !product.publication_visible) return 'excluded';
  return product.publication_status ?? 'unknown';
}

export function matchesCatalogListFilters(product: ProductDraft, search: string, publication: PublicationFilter) {
  if (publication && productPublicationState(product) !== publication) return false;
  const query = search.trim().toLowerCase();
  return !query || [product.name, product.internal_name].some(value => value.toLowerCase().includes(query));
}

export function catalogListCategoryFilter(salesSelected: boolean, categories: ManagedCategory[], requested: string) {
  if (!salesSelected || categories.length < 2) return {options: [], value: ''};

  const root = categories.find(category => !category.parent_id);
  // The scope and its sole root include the same category IDs.
  const entireScopeId = root && categories.every(category => category.id === root.id || category.parent_id === root.id)
    ? root.id
    : undefined;
  const parentIds = new Set(categories.map(category => category.parent_id));
  const names = new Map(categories.map(category => [category.id, category.name]));
  const options = categories.filter(category => category.id !== entireScopeId).map(category => {
    const parentName = category.parent_id ? names.get(category.parent_id) : undefined;
    const prefix = parentName && parentName !== category.name ? `${parentName} > ` : '';
    const all = parentIds.has(category.id) ? ' 전체' : '';
    const inactive = category.is_active === false ? ' (사용 중지)' : '';
    return {value: category.id, label: `${prefix}${category.name}${all}${inactive}`};
  });
  return {
    options: [{value: '', label: '전체 세부 카테고리'}, ...options],
    value: options.some(option => option.value === requested) ? requested : '',
  };
}
