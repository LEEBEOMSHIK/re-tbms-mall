'use client';
import {useId} from 'react';
import {FormLabel,FormSelect} from './ui/form-controls';
import {categoryOptions,type ManagedCategory} from '@/lib/category-scope';
export function CategoryFilter({categories,value,onChange}:{categories:ManagedCategory[];value:string;onChange:(value:string)=>void}) {
  const id=useId();
  return <div className="ds-form managed-category-filter" style={{maxWidth:520,marginBlock:'16px 24px'}}>
    <FormLabel htmlFor={id}>세부 카테고리</FormLabel>
    <FormSelect id={id} value={value} onChange={onChange} options={categoryOptions(categories)}/>
  </div>;
}
