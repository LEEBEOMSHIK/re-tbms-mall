'use client';
import {BrandLogo} from '@/components/brand-logo';
import {SidebarWidthControl} from './sidebar-width';

import Link from 'next/link';
import {loadAdminNavigation} from '@/lib/load-admin-navigation';
import { adminSection } from '@/lib/admin-navigation';
import { DEFAULT_ADMIN_MENU, MENU_ITEMS, parseAdminMenu, type AdminMenuGroup, type AdminMenuState } from '@/lib/admin-menu';
import { SiteSettingsButton } from '@/components/site-settings';
import { SiteSettingsContent } from '@/components/site-settings-content';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {canOpenAdminPath, homeForAdmin, PASSWORD_PATH, roleLabels, type AdminIdentity} from '@/lib/admin-permissions';

function MenuGroup({group,path,role,onNavigate}:{group:AdminMenuGroup;path:string;role:AdminIdentity['role'];onNavigate:()=>void}) {
  const [expanded,setExpanded]=useState(true);
  const items=group.items.filter(item=>item.visible&&canOpenAdminPath(role,MENU_ITEMS.find(menu=>menu.id===item.id)!.href));
  if(!group.visible||!items.length)return null;
  return <section className="admin-nav-group"><button type="button" className="admin-nav-group-toggle" aria-expanded={expanded} aria-controls={`admin-group-${group.id}`} onClick={()=>setExpanded(!expanded)}><span>{group.label}</span><svg viewBox="0 0 20 20" aria-hidden="true" className={expanded?'is-open':''}><path d="m6 8 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg></button><div id={`admin-group-${group.id}`} hidden={!expanded}>{items.map(item=>{const menu=MENU_ITEMS.find(menu=>menu.id===item.id)!;return <Link key={item.id} href={menu.href} onClick={onNavigate} aria-current={adminSection(path)===menu.href?'page':undefined}>{menu.label}</Link>})}</div></section>;
}
export function AdminNavigation({identity}:{identity:AdminIdentity}){
  const path=usePathname();const router=useRouter();const [busy,setBusy]=useState(false);const [menuOpen,setMenuOpen]=useState(false);const [error,setError]=useState('');
  const [config,setConfig]=useState<AdminMenuState>(DEFAULT_ADMIN_MENU);const [configError,setConfigError]=useState('');const [retry,setRetry]=useState(0);const [loaded,setLoaded]=useState(false);const mobileToggle=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(identity.must_change_password)return;
    const controller=new AbortController();let active=true;let savedDuringRequest=false;
    function updated(event:Event){try{const state=parseAdminMenu((event as CustomEvent).detail);savedDuringRequest=true;setConfig(state);setLoaded(true);setConfigError('');}catch{/* Ignore events that do not match the server contract. */}}
    window.addEventListener('admin-navigation-updated',updated);
    void loadAdminNavigation(controller.signal).then(state=>{if(active&&!savedDuringRequest){setConfig(state);setLoaded(true);setConfigError('');}}).catch(error=>{if(active&&!savedDuringRequest)setConfigError(error.message);});
    return()=>{active=false;controller.abort();window.removeEventListener('admin-navigation-updated',updated);};
  },[retry,identity.must_change_password]);
  function closeMenu(){setMenuOpen(false);if(menuOpen)mobileToggle.current?.focus();}
  async function logout(){setBusy(true);setError('');try{const response=await fetch('/api/admin/session',{method:'DELETE',credentials:'same-origin',signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error();router.replace('/admin/login');router.refresh();}catch{setError('로그아웃하지 못했습니다. 다시 시도해 주세요.');setBusy(false);}}
  return <aside className="admin-sidebar" aria-label="관리자 작업 공간" onKeyDown={event=>{if(event.key==='Escape'&&menuOpen&&!(event.target instanceof Element&&event.target.closest('dialog'))){event.preventDefault();closeMenu();}}}>
    <div className="admin-sidebar-brand"><Link className="wordmark" href={homeForAdmin(identity.role)} aria-label="RE:TAG 관리자 홈"><BrandLogo/><span>ADMINISTRATION</span></Link><button ref={mobileToggle} type="button" className="admin-menu-toggle" aria-expanded={menuOpen} aria-controls="admin-sidebar-menu" onClick={()=>setMenuOpen(!menuOpen)}>{menuOpen?'메뉴 닫기':'메뉴 열기'}</button></div>
    <div id="admin-sidebar-menu" className={`admin-sidebar-menu${menuOpen?' is-open':''}`}>
      <section className="admin-identity" aria-label="관리자 계정"><span className="admin-identity-icon" aria-hidden="true">A</span><div><strong>{identity.name}</strong><p>{identity.id?roleLabels[identity.role]:'관리자 세션'}</p></div><SiteSettingsButton><SiteSettingsContent /></SiteSettingsButton></section>
      {configError&&<div className="admin-nav-notice" role="status"><p>{configError} {loaded?'마지막으로 확인한 메뉴를 표시합니다.':'기본 메뉴를 표시합니다.'}</p><button type="button" onClick={()=>setRetry(value=>value+1)}>메뉴 다시 불러오기</button></div>}
      {!identity.must_change_password && <nav aria-label="관리자 메뉴">{config.groups.map(group=><MenuGroup key={`${group.id}:${path}`} group={group} path={path} role={identity.role} onNavigate={closeMenu}/>)}</nav>}
      <div className="admin-sidebar-actions">
        {identity.role==='support' && !identity.must_change_password && <>
          <Link href="/admin/faq" aria-current={path.startsWith('/admin/faq')?'page':undefined} onClick={closeMenu}>자주 묻는 질문 관리</Link>
          <Link href="/admin/inquiries" aria-current={path.startsWith('/admin/inquiries')?'page':undefined} onClick={closeMenu}>1:1 문의 관리</Link>
        </>}
        {identity.role==='owner' && !identity.must_change_password && <>
          {identity.id && <Link href="/admin/accounts" aria-current={path.startsWith('/admin/accounts')?'page':undefined} onClick={closeMenu}>관리자 계정 관리</Link>}
          <Link href="/admin/guide" aria-current={path==='/admin/guide'?'page':undefined} onClick={closeMenu}>사용 가이드</Link>
          <Link href="/admin/navigation" aria-current={path==='/admin/navigation'||path.startsWith('/admin/navigation/')?'page':undefined} onClick={closeMenu}>메뉴 관리</Link>
        </>}
        {identity.id && <Link href={PASSWORD_PATH} aria-current={path===PASSWORD_PATH?'page':undefined} onClick={closeMenu}>비밀번호 변경</Link>}
        <Link href="/">쇼핑몰 보기 ↗</Link>
        <button disabled={busy} onClick={()=>void logout()}>{busy?'로그아웃 중…':'로그아웃'}</button>
      </div>
      {error&&<p role="alert" className="admin-session-error">{error}</p>}
    </div>
    <SidebarWidthControl/>
  </aside>;
}
