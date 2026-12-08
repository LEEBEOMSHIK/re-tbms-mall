'use client';

import {createContext, useContext, type ReactNode} from 'react';
import type {AdminRole} from '@/lib/admin-permissions';

const roleContext = createContext<AdminRole>('owner');

export function AdminRoleProvider({role,children}:{role:AdminRole; children:ReactNode}) {
  return <roleContext.Provider value={role}>{children}</roleContext.Provider>;
}

export function useAdminRole() { return useContext(roleContext); }
