import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { crmService } from '../../services/crmService.js';

// 영업관리(노션 연동 + 조사대상): 조사대상 체크 -> 업체관리로 넘기기, 업체 카드 -> 업체 페이지. 모바일 우선.
const TABS = [
  ['targets', '업체관리'],
  ['records', '진행 기록'],
  ['contracts', '계약 관리'],
];
const TAB_LABEL = { targets: '업체관리', records: '진행 기록', contracts: '계약 관리' };
const STAGE_FALLBACK = ['발굴', '첫 연락', '상담·미팅', '제안·견적', '협상', '계약 완료', '보류', '실패'];
const ROLE_LABEL = { super: '수퍼어드민', admin: '관리자', member: '임직원', viewer: '조회만' };
// 계약 상품별 금액 선택지(확정 서비스 기준). 노션 '상품' 단일 선택에는 첫 상품을 대표로 넣는다.
const CONTRACT_PRODUCTS = [
  '웹사이트 기본형', '웹사이트 프리미엄', 'ERP·그룹웨어',
  'AI 진단', 'AI 시범', 'AI 본구축',
  'SNS 운영', '광고 운영', '명함·인쇄', '기타',
];
const NOTION_PRODUCT = {
  '웹사이트 기본형': '홈페이지 기본형', '웹사이트 프리미엄': '홈페이지 프리미엄',
  'AI 시범': 'AI PoC', 'AI 본구축': '기타', 'SNS 운영': '기타', '광고 운영': '기타',
};
const STAGE_COLORS = {
  '발굴': '#64748b', '첫 연락': '#0284c7', '상담·미팅': '#7c3aed', '제안·견적': '#d97706',
  '협상': '#db2777', '계약 완료': '#16a34a', '보류': '#a16207', '실패': '#b91c1c',
};

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const addDays = (base, days) => {
  const d = new Date(`${base}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const num = (v) => {
  const n = Number(String(v || '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const norm = (v) => String(v || '').replace(/\s+/g, '').toLowerCase();
const oneLine = (v) => String(v || '').replace(/\s+/g, ' ').trim();
// 예시·테스트 데이터는 목록에는 남기되 대시보드 집계에서는 뺀다.
const isExampleRow = (row) => Object.values(row?.props || {}).some((v) =>
  /\(예시\)|예시\s*데이터|테스트\s*데이터/.test(String(v || '')) || oneLine(v) === '테스트');
// 담당 표시는 그룹웨어 배정을 우선하고, 없으면 노션 '담당 직원'을 쓴다.
const assigneeLabelOf = (row) => row?.assignee?.label
  || (oneLine(row?.props?.['담당 직원']) && oneLine(row.props['담당 직원']) !== '미배정'
    ? oneLine(row.props['담당 직원']) : '미할당');

function FieldInput({ field, value, onChange, relationOptions }) {
  const set = (v) => onChange(field.name, v);
  if (field.type === 'relation') {
    const selected = Array.isArray(value) ? (value[0] || '') : (value || '');
    return (
      <select value={selected} onChange={(e) => set(e.target.value ? [e.target.value] : [])} aria-label={`${field.name} 연결 업체`}>
        <option value="">연결 안 함</option>
        {(relationOptions || []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    );
  }
  if (field.type === 'select' || field.type === 'status') {
    return (
      <select value={value || ''} onChange={(e) => set(e.target.value)}>
        <option value="">선택 안 함</option>
        {value && !(field.options || []).includes(value) && <option value={value}>{value}</option>}
        {(field.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (field.type === 'checkbox') {
    return (
      <select value={value || ''} onChange={(e) => set(e.target.value)}>
        <option value="">아니오</option>
        <option value="예">예</option>
      </select>
    );
  }
  if (field.type === 'rich_text' || field.type === 'title') {
    return (
      <textarea
        rows={field.type === 'title' ? 1 : 3}
        value={value || ''}
        onChange={(e) => set(e.target.value)}
        placeholder={field.name}
      />
    );
  }
  const type = field.type === 'date' ? 'date'
    : field.type === 'number' ? 'number'
    : field.type === 'email' ? 'email'
    : field.type === 'url' ? 'url'
    : field.type === 'phone_number' ? 'tel'
    : 'text';
  return (
    <input
      type={type}
      value={field.type === 'date' ? (value || '').slice(0, 10) : (value || '')}
      onChange={(e) => set(e.target.value)}
      placeholder={field.type === 'multi_select' ? '쉼표로 나눠 적으세요' : field.name}
    />
  );
}

// ---- CSV·엑셀 업로드 파싱 ----
const IMPORT_COLS = ['업체명', '지역', '업종', '홈페이지', '홈페이지 상태', '블로그 유/무', '블로그 주소', '전화', '휴대폰', '이메일', '담당자', '제안 상품', '제안 서비스', '근거', '출처', '확인일'];
const SUGGESTED_PRODUCTS = ['웹사이트 제작', '그룹웨어', 'ERP', '영업관리 시스템', 'AI 업무자동화', '온라인·SNS 광고대행'];

function parseCsvText(text) {
  const rows = [];
  let row = []; let cell = ''; let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

// xlsx(zip) 최소 파서: sharedStrings + 첫 시트만 읽는다. 무거운 라이브러리 없이 브라우저 기본 기능 사용.
async function unzipEntries(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('엑셀 파일을 읽지 못했습니다.');
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = {};
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const size = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = bytes.subarray(dataStart, dataStart + size);
    entries[name] = { method, data };
    offset += 46 + nameLen + extraLen + commentLen;
  }
  const read = async (name) => {
    const entry = entries[name];
    if (!entry) return '';
    if (entry.method === 0) return decoder.decode(entry.data);
    const stream = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  };
  return { names: Object.keys(entries), read };
}

async function parseXlsx(buffer) {
  const zip = await unzipEntries(buffer);
  const sharedXml = await zip.read('xl/sharedStrings.xml');
  const shared = [];
  if (sharedXml) {
    const doc = new DOMParser().parseFromString(sharedXml, 'text/xml');
    doc.querySelectorAll('si').forEach((si) => {
      shared.push([...si.querySelectorAll('t')].map((t) => t.textContent).join(''));
    });
  }
  const sheetName = zip.names.find((n) => /^xl\/worksheets\/sheet1\.xml$/.test(n))
    || zip.names.find((n) => /^xl\/worksheets\/.+\.xml$/.test(n));
  if (!sheetName) throw new Error('엑셀 시트를 찾지 못했습니다.');
  const doc = new DOMParser().parseFromString(await zip.read(sheetName), 'text/xml');
  const colIndex = (ref) => {
    const letters = (ref || '').replace(/[^A-Z]/g, '');
    let idx = 0;
    for (const ch of letters) idx = idx * 26 + (ch.charCodeAt(0) - 64);
    return idx - 1;
  };
  const rows = [];
  doc.querySelectorAll('row').forEach((rowEl) => {
    const cells = [];
    rowEl.querySelectorAll('c').forEach((c) => {
      const idx = colIndex(c.getAttribute('r'));
      const type = c.getAttribute('t');
      let value = '';
      if (type === 's') value = shared[Number(c.querySelector('v')?.textContent)] || '';
      else if (type === 'inlineStr') value = [...c.querySelectorAll('t')].map((t) => t.textContent).join('');
      else value = c.querySelector('v')?.textContent || '';
      cells[idx] = value;
    });
    if (cells.some((c) => String(c || '').trim())) rows.push(cells.map((c) => c || ''));
  });
  return rows;
}

// 표(첫 행 머리글) -> 업로드 행 목록. 머리글 이름으로 열을 맞춘다.
function tableToImportRows(table) {
  if (!table.length) return [];
  const head = table[0].map((h) => String(h || '').trim());
  const index = Object.fromEntries(IMPORT_COLS.map((col) => [col, head.indexOf(col)]));
  if (index['업체명'] < 0) throw new Error("첫 행에 '업체명' 열이 있어야 합니다. 양식을 내려받아 맞춰 주세요.");
  return table.slice(1).map((cells) => {
    const row = {};
    for (const col of IMPORT_COLS) row[col] = index[col] >= 0 ? String(cells[index[col]] ?? '').trim() : '';
    // '블로그' 한 열 양식도 받는다: 주소면 블로그 주소+있음, 유/무면 유/무로 나눈다.
    const blogIdx = head.indexOf('블로그');
    const blogVal = blogIdx >= 0 ? String(cells[blogIdx] ?? '').trim() : '';
    if (blogVal && !row['블로그 유/무'] && !row['블로그 주소']) {
      if (/^(https?:\/\/|www\.|blog\.)/i.test(blogVal)) { row['블로그 주소'] = blogVal; row['블로그 유/무'] = '있음'; }
      else row['블로그 유/무'] = blogVal;
    }
    if (row['블로그 주소'] && !row['블로그 유/무']) row['블로그 유/무'] = '있음';
    return row;
  }).filter((row) => Object.values(row).some(Boolean));
}

const CRM_CSS = `
.gw-crm-page,.gw-crm-page *{box-sizing:border-box}
.gw-crm-page{max-width:1280px;margin:0 auto;padding:0 4px 32px;font-size:14px}
.gw-crm-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin:6px 0 8px}
.gw-crm-head h1{font-size:20px;margin:0}
.gw-crm-head span{color:#64748b;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-menu{position:sticky;top:0;z-index:5;display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;background:#f1f5f9;border:1px solid #d9dee6;border-radius:12px;padding:4px;margin:0 0 10px}
.gw-crm-menu::-webkit-scrollbar{display:none}
.gw-crm-menu button{flex:0 0 auto;border:0;background:transparent;border-radius:9px;padding:9px 14px;font:inherit;font-size:13px;font-weight:700;color:#334155;cursor:pointer;min-height:38px;white-space:nowrap}
.gw-crm-menu button.is-on{background:#2563eb;color:#fff}
.gw-crm-menu button.is-side{margin-left:auto;color:#475569}
.gw-crm-menu button.is-side + button.is-side{margin-left:0}
.gw-crm-dash{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:6px;margin:0 0 8px}
.gw-crm-stat{border:1px solid #d9dee6;border-radius:10px;padding:8px 10px;background:#fff;text-align:left;cursor:pointer;font:inherit;min-height:54px}
.gw-crm-stat b{display:block;font-size:16px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-stat span{color:#5b6575;font-size:11px;white-space:nowrap}
.gw-crm-stat.is-on{border-color:#2563eb;box-shadow:0 0 0 1px #2563eb inset}
.gw-crm-stat.is-alert b{color:#c2410c}
.gw-crm-charts{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:0 0 10px}
.gw-crm-chart{border:1px solid #d9dee6;border-radius:12px;background:#fff;padding:10px 12px;min-width:0}
.gw-crm-chart h3{margin:0 0 8px;font-size:13px;color:#1e293b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-bar-row{display:grid;grid-template-columns:64px 1fr auto;align-items:center;gap:8px;width:100%;border:0;background:transparent;padding:2px 0;font:inherit;font-size:12px;text-align:left;cursor:default;min-height:22px}
button.gw-crm-bar-row{cursor:pointer}
.gw-crm-bar-row .lb{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#334155}
.gw-crm-bar-row .vl{white-space:nowrap;font-weight:700;color:#1e293b}
.gw-crm-bar-track{height:12px;background:#eef2f7;border-radius:6px;overflow:hidden;min-width:0}
.gw-crm-bar-fill{display:block;height:100%;border-radius:6px}
.gw-crm-bar-row.is-on .lb{color:#2563eb;font-weight:800}
.gw-crm-donut-wrap{display:flex;align-items:center;gap:12px}
.gw-crm-legend{display:grid;gap:3px;font-size:12px;min-width:0}
.gw-crm-legend button{display:flex;align-items:center;gap:6px;border:0;background:transparent;font:inherit;font-size:12px;padding:1px 0;cursor:pointer;text-align:left;white-space:nowrap;color:#334155}
.gw-crm-legend i{width:9px;height:9px;border-radius:3px;flex:0 0 auto}
.gw-crm-legend b{margin-left:auto;padding-left:10px}
.gw-crm-months{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;align-items:end;height:104px}
.gw-crm-month{display:grid;justify-items:center;align-content:end;gap:3px;height:100%;min-width:0}
.gw-crm-month .mv{font-size:11px;font-weight:700;white-space:nowrap}
.gw-crm-month .mb{width:70%;max-width:34px;background:#2563eb;border-radius:5px 5px 0 0;min-height:2px}
.gw-crm-month .ml{font-size:11px;color:#64748b;white-space:nowrap}
.gw-crm-recent{display:grid;gap:4px}
.gw-crm-recent button{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;border:0;border-bottom:1px solid #eef2f7;background:transparent;padding:5px 0;font:inherit;font-size:12px;text-align:left;cursor:pointer;min-width:0}
.gw-crm-recent .rt{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:700;color:#1e293b}
.gw-crm-recent .rc{color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-recent .rd{color:#94a3b8;white-space:nowrap}
.gw-crm-chart-empty{color:#94a3b8;font-size:12px;padding:14px 0;text-align:center}
.gw-crm-asg{display:grid;gap:2px;padding:6px 0;border-bottom:1px solid #eef2f7;min-width:0}
.gw-crm-asg:last-child{border-bottom:0}
.gw-crm-asg-head{display:flex;align-items:baseline;gap:6px;min-width:0}
.gw-crm-asg-head b{font-size:12px;color:#1e293b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-asg-head span{margin-left:auto;font-size:12px;font-weight:700;color:#1e293b;white-space:nowrap}
.gw-crm-asg-meta{display:flex;flex-wrap:wrap;gap:4px;font-size:11px;color:#475569}
.gw-crm-asg-meta i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:3px}
.gw-crm-asg-meta .tag{border:1px solid #e2e8f0;border-radius:999px;padding:1px 7px;white-space:nowrap}
.gw-crm-asg-meta .tag.today{border-color:#f59e0b;color:#b45309;font-weight:700}
.gw-crm-asg-meta .tag.over{border-color:#fca5a5;color:#b91c1c;font-weight:700}
.gw-crm-stages{display:flex;flex-wrap:wrap;gap:5px;margin:0 0 8px}
.gw-crm-chip{border:1px solid #d9dee6;background:#fff;border-radius:999px;padding:5px 10px;cursor:pointer;font:inherit;font-size:12px;min-height:30px}
.gw-crm-chip i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px}
.gw-crm-chip.is-on{background:#2563eb;color:#fff;border-color:#2563eb}
.gw-crm-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 8px}
.gw-crm-tools input[type=search]{flex:1 1 170px;min-width:0}
.gw-crm-tools input,.gw-crm-tools select{padding:8px 10px;border:1px solid #c9d1dd;border-radius:9px;font:inherit;min-height:38px;background:#fff}
.gw-crm-new{padding:9px 16px;border:0;border-radius:9px;background:#2563eb;color:#fff;font:inherit;font-size:14px;font-weight:700;cursor:pointer;min-height:38px;white-space:nowrap}
.gw-crm-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(262px,1fr));gap:8px}
.gw-crm-company{display:block;width:100%;text-align:left;border:1px solid #d9dee6;border-radius:12px;background:#fff;padding:10px 12px;cursor:pointer;font:inherit;box-shadow:0 1px 2px rgba(15,23,42,.05)}
.gw-crm-company:active{background:#f3f7ff}
.gw-crm-company-top{display:flex;align-items:center;gap:7px;min-width:0}
.gw-crm-code{color:#64748b;font-size:11px;font-weight:700;white-space:nowrap}
.gw-crm-name{font-size:15px;font-weight:800;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-badge{color:#fff;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:700;white-space:nowrap}
.gw-crm-line{color:#475569;font-size:12px;margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-line b{color:#1e293b}
.gw-crm-due-over{color:#c2410c;font-weight:800}
.gw-crm-due-today{color:#b45309;font-weight:800}
.gw-crm-card-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:7px;min-height:28px}
.gw-crm-amount{font-weight:800;white-space:nowrap;font-size:13px}
.gw-crm-call{display:inline-flex;align-items:center;min-height:32px;padding:5px 12px;border-radius:999px;background:#dcfce7;color:#166534;font-weight:800;text-decoration:none;font-size:13px}
.gw-crm-empty{border:1px dashed #c9d1dd;border-radius:12px;padding:22px;text-align:center;color:#64748b}
.gw-crm-back{min-height:38px;padding:8px 12px;border:1px solid #c9d1dd;border-radius:9px;background:#fff;font:inherit;cursor:pointer;margin:0 0 8px}
.gw-crm-panel{border:1px solid #d9dee6;border-radius:12px;background:#fff;padding:12px;margin:0 0 8px}
.gw-crm-panel h2{margin:0;font-size:19px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-panel h3{margin:0 0 8px;font-size:15px}
.gw-crm-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:6px;margin:8px 0}
.gw-crm-summary div{background:#f8fafc;border-radius:9px;padding:7px 9px}
.gw-crm-summary span{display:block;color:#64748b;font-size:11px;white-space:nowrap}
.gw-crm-summary b{display:block;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.gw-crm-progress{height:8px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin:7px 0 3px}
.gw-crm-progress i{display:block;height:100%;background:#2563eb;border-radius:999px}
.gw-crm-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(178px,1fr));gap:9px}
.gw-crm-form label{display:block;font-size:12px;color:#475569;font-weight:700;min-width:0}
.gw-crm-form input,.gw-crm-form select,.gw-crm-form textarea{display:block;width:100%;margin-top:4px;padding:9px 10px;border:1px solid #c9d1dd;border-radius:9px;font:inherit;min-height:40px;background:#fff;color:#111827}
.gw-crm-form .wide{grid-column:1/-1}
.gw-crm-btns{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}
.gw-crm-btns button,.gw-crm-btns a{min-height:40px;padding:9px 15px;border-radius:10px;font:inherit;font-weight:800;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.gw-crm-danger{border:1px solid #fecaca;background:#fff1f2;color:#b91c1c}
.gw-crm-timeline{display:grid;gap:6px}
.gw-crm-item{border:1px solid #e2e8f0;border-radius:10px;padding:9px 11px;background:#fbfcfe;text-align:left;width:100%;font:inherit;min-width:0}
.gw-crm-item-title{font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.gw-crm-item-sub{color:#64748b;font-size:12px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-item-btns{display:flex;gap:6px;margin-top:7px}
.gw-crm-item-btns button{min-height:34px;padding:6px 12px;border:1px solid #c9d1dd;border-radius:8px;background:#fff;font:inherit;font-size:13px;cursor:pointer}
.gw-crm-small{font-size:12px;color:#64748b}
.gw-crm-import{overflow-x:auto;margin-top:8px}
.gw-crm-import table{border-collapse:collapse;width:100%;font-size:12px;min-width:720px}
.gw-crm-import th,.gw-crm-import td{border:1px solid #e2e8f0;padding:6px 8px;text-align:left;white-space:nowrap;max-width:220px;overflow:hidden;text-overflow:ellipsis}
.gw-crm-import th{background:#f8fafc}
.gw-crm-import tr.is-dup td{color:#b45309;background:#fffbeb}
.gw-crm-import tr.is-bad td{color:#b91c1c;background:#fff1f2}
.gw-sales-prospects{border:1px solid #d9dee6;border-radius:12px;background:#fff;overflow-x:auto}
.gw-sales-prospects table{border-collapse:collapse;width:100%;min-width:860px;font-size:13px}
.gw-sales-prospects th,.gw-sales-prospects td{border-bottom:1px solid #eef2f7;padding:8px;text-align:left;vertical-align:top}
.gw-sales-prospects th{background:#f8fafc;white-space:nowrap;font-size:12px;color:#475569}
.gw-sales-prospects td:first-child,.gw-sales-prospects th:first-child{width:38px;text-align:center}
.gw-sales-prospects input[type=checkbox]{width:18px;height:18px;cursor:pointer}
.gw-sales-prospects tr.is-done td{color:#94a3b8;background:#f8fafc}
.gw-sales-prospects tr.is-excluded td{color:#94a3b8}
.gw-sales-name{font-weight:800;white-space:nowrap}
.gw-sales-sub{color:#64748b;font-size:12px;margin-top:2px;max-width:320px}
.gw-sales-status{display:inline-block;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:800;white-space:nowrap;background:#e0f2fe;color:#075985}
.gw-sales-status.is-done{background:#dcfce7;color:#166534}
.gw-sales-status.is-excluded{background:#e2e8f0;color:#64748b}
.gw-sales-rowbtns{display:flex;gap:5px;flex-wrap:wrap}
.gw-sales-rowbtns button{min-height:30px;padding:4px 10px;border:1px solid #c9d1dd;border-radius:8px;background:#fff;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
@media (max-width:980px){.gw-crm-charts{grid-template-columns:1fr 1fr}}
@media (max-width:640px){
  .gw-crm-dash{grid-template-columns:repeat(3,1fr)}
  .gw-crm-charts{grid-template-columns:1fr}
  .gw-crm-cards{grid-template-columns:1fr}
  .gw-crm-tools select{flex:1 1 28%}
  .gw-crm-form{grid-template-columns:1fr 1fr}
  .gw-crm-stat b{font-size:14px}
  .gw-crm-menu{margin-left:-4px;margin-right:-4px;border-radius:0;border-left:0;border-right:0}
}
`;

export default function CrmPage() {
  const initialParams = new URLSearchParams(window.location.search);
  const initialView = ['dashboard', 'prospects', 'targets', 'records', 'contracts'].includes(initialParams.get('view'))
    ? initialParams.get('view') : 'dashboard';
  const [tab, setTab] = useState(['targets', 'records', 'contracts'].includes(initialView) ? initialView : 'targets');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(null); // {key,id,values,quick}
  const [busy, setBusy] = useState(false);
  const [detailId, setDetailId] = useState('');
  const [detailValues, setDetailValues] = useState(null);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState(initialParams.get('stage') || '');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [dueFilter, setDueFilter] = useState(['overdue', 'today', 'week'].includes(initialParams.get('due')) ? initialParams.get('due') : '');
  const [sort, setSort] = useState('due');
  const [perm, setPerm] = useState(null);
  const [importRows, setImportRows] = useState(null); // [{row,include,dup,error}]
  const [importDest, setImportDest] = useState('targets'); // targets|prospects
  const [prospects, setProspects] = useState(null); // 조사대상 목록
  const [prospectChecked, setProspectChecked] = useState(() => new Set());
  const [prospectSearch, setProspectSearch] = useState('');
  const [prospectStatus, setProspectStatus] = useState('');
  const [prospectForm, setProspectForm] = useState(null); // {id, values}
  const importFileRef = useRef(null); // {me:{loginId,label,role}, members:[...]}
  const formRef = useRef(null);
  // 입력 폼이 열리면 폼 위치로 스크롤하고 첫 입력칸에 포커스한다(아래쪽에 열려 안 보이는 문제 방지).
  useEffect(() => {
    if (!form) return;
    const el = formRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const first = el.querySelector('input, textarea, select');
    if (first) first.focus({ preventScroll: true });
  }, [form?.key, form?.id, form?.quick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [view, setView] = useState(initialView); // dashboard|prospects|targets|records|contracts|perm
  const myRole = perm?.me?.role || 'member';
  const isAdmin = myRole === 'super' || myRole === 'admin';
  const canEdit = myRole !== 'viewer';

  const load = useCallback(() => {
    setError('');
    Promise.all(TABS.map(([key]) => crmService.list(key).then((d) => [key, d])))
      .then((entries) => setData(Object.fromEntries(entries)))
      .catch((problem) => {
        setData({ targets: { rows: [], schema: [] }, records: { rows: [], schema: [] }, contracts: { rows: [], schema: [] } });
        setError(problem?.message || '영업관리 데이터를 불러오지 못했습니다.');
      });
  }, []);
  const loadProspects = useCallback(() => {
    crmService.prospects()
      .then((d) => setProspects(d.rows || []))
      .catch((problem) => { setProspects([]); setError(problem?.message || '조사대상을 불러오지 못했습니다.'); });
  }, []);
  useEffect(() => { load(); loadProspects(); }, [load, loadProspects]);
  useEffect(() => { crmService.me().then(setPerm).catch(() => setPerm(null)); }, []);

  // 업체 페이지를 브라우저 히스토리에 쌓아 뒤로가기=목록, 앞으로가기=업체 페이지 복원이 되게 한다.
  const crmUrl = (id) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('company', id);
    else url.searchParams.delete('company');
    return url;
  };
  const openDetail = (id) => {
    if (!id || id === detailId) return;
    window.history.pushState({ gwCrmDetailId: id, gwCrmPushed: true }, '', crmUrl(id));
    setDetailId(id);
    window.scrollTo({ top: 0 });
  };
  const closeDetail = () => {
    window.history.replaceState({ gwCrmDetailId: '', gwCrmPushed: false }, '', crmUrl(''));
    setDetailId('');
  };
  const backToList = () => {
    setForm(null);
    if (window.history.state?.gwCrmDetailId && window.history.state?.gwCrmPushed) window.history.back();
    else closeDetail();
  };
  useEffect(() => {
    const initialId = new URLSearchParams(window.location.search).get('company') || '';
    window.history.replaceState(
      { gwCrmDetailId: initialId, gwCrmPushed: false },
      '',
      crmUrl(initialId),
    );
    if (initialId) setDetailId(initialId);
    const onPopState = (event) => {
      const id = event.state?.gwCrmDetailId
        ?? new URLSearchParams(window.location.search).get('company')
        ?? '';
      setForm(null);
      setDetailId(id || '');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rowsOf = (key) => data?.[key]?.rows || [];
  const schemaOf = (key) => data?.[key]?.schema || [];
  const titleNameOf = (key) => schemaOf(key).find((f) => f.type === 'title')?.name;
  const companyName = (row) => row?.props[titleNameOf('targets')] || row?.props['고객사'] || '(이름 없음)';
  const rowTitle = (key, row) => row?.props[titleNameOf(key)] || '(제목 없음)';
  const companyById = useMemo(
    () => Object.fromEntries(rowsOf('targets').map((r) => [r.id, r])),
    [data], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const codeField = schemaOf('targets').find((f) => f.name === '업체코드');
  const companyCode = (row) => {
    if (!row) return '';
    const saved = codeField ? oneLine(row.props['업체코드']) : '';
    if (saved) return saved;
    return `A-${String(row.id || '').replace(/-/g, '').slice(-6).toUpperCase()}`;
  };
  const nextCode = () => {
    if (!codeField) return '';
    const max = rowsOf('targets').reduce((m, r) => {
      const n = parseInt(String(r.props['업체코드'] || '').replace(/[^0-9]/g, ''), 10);
      return Number.isFinite(n) ? Math.max(m, n) : m;
    }, 0);
    return `A-${String(max + 1).padStart(4, '0')}`;
  };
  const relationOptions = (field) => rowsOf(field.relationKey || 'targets').map((r) => ({
    id: r.id,
    label: `${companyCode(r)} ${companyName(r)}`,
  }));
  const related = (key, companyId) => rowsOf(key).filter((r) =>
    Object.values(r.relations || {}).some((ids) => ids.includes(companyId)));
  const relatedCompany = (row) => {
    const ids = Object.values(row.relations || {}).flat();
    return ids.map((id) => companyById[id]).find(Boolean) || null;
  };
  const editableOf = (key) => schemaOf(key).filter((f) => f.editable);
  const amountField = (key) => {
    const nums = schemaOf(key).filter((f) => f.type === 'number');
    const pick = (re) => nums.find((f) => re.test(f.name))?.name;
    return (key === 'targets' ? pick(/예상\s*금액/) : pick(/계약\s*금액/))
      || pick(/금액/) || pick(/매출|단가/) || nums[0]?.name;
  };
  const phoneOf = (row) => {
    const f = schemaOf('targets').find((x) => x.type === 'phone_number' || /연락처|전화|휴대/.test(x.name));
    const v = f ? oneLine(row.props[f.name]) : '';
    return v.replace(/[^0-9+]/g, '').length >= 7 ? v : '';
  };
  const emailOf = (row) => {
    const f = schemaOf('targets').find((x) => x.type === 'email' || /이메일|메일/.test(x.name));
    const v = f ? oneLine(row.props[f.name]) : '';
    return v.includes('@') ? v : '';
  };

  const stages = data?.targets?.stages?.length ? data.targets.stages : STAGE_FALLBACK;
  const owners = useMemo(
    () => [...new Set(rowsOf('targets').map((r) => r.props['담당 직원']).filter(Boolean))],
    [data], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const today = todayStr();
  const weekEnd = addDays(today, 7);
  const targets = rowsOf('targets');
  // 대시보드 집계용 실제 데이터: 예시·테스트 제외, 계약은 '계약 상태'가 있는 건만 계약으로 센다.
  const dashTargets = targets.filter((r) => !isExampleRow(r));
  const dashContracts = rowsOf('contracts').filter((r) => !isExampleRow(r) && oneLine(r.props['계약 상태']));
  const dashRecords = rowsOf('records').filter((r) => !isExampleRow(r));
  const excludedCount = (targets.length - dashTargets.length)
    + (rowsOf('contracts').length - dashContracts.length)
    + (rowsOf('records').length - dashRecords.length);
  const dueOf = (r) => (r.props['다음 연락일'] || '').slice(0, 10);
  const overdue = dashTargets.filter((r) => dueOf(r) && dueOf(r) < today);
  const dueToday = dashTargets.filter((r) => dueOf(r) === today);
  const dueWeek = dashTargets.filter((r) => dueOf(r) && dueOf(r) >= today && dueOf(r) <= weekEnd);
  const expectedSum = amountField('targets') ? dashTargets.reduce((s, r) => s + num(r.props[amountField('targets')]), 0) : 0;
  const contractSum = amountField('contracts') ? dashContracts.reduce((s, r) => s + num(r.props[amountField('contracts')]), 0) : 0;
  const doneCount = dashTargets.filter((r) => r.props['단계'] === '계약 완료').length;
  const doneRate = dashTargets.length ? Math.round((doneCount / dashTargets.length) * 100) : 0;

  const relationPreset = (key, companyId) => {
    const preset = {};
    for (const f of editableOf(key)) {
      if (f.type === 'relation' && (f.relationKey || 'targets') === 'targets') preset[f.name] = [companyId];
    }
    return preset;
  };

  const openForm = (key, row, preset = {}, quick = false) => {
    const values = {};
    for (const f of editableOf(key)) {
      values[f.name] = f.type === 'relation'
        ? [...(row?.relations?.[f.name] || [])]
        : (row?.props[f.name] || '');
    }
    Object.assign(values, preset);
    if (!row && key === 'targets') {
      if ('단계' in values && !values['단계']) values['단계'] = '발굴';
      if ('담당 직원' in values && !values['담당 직원']) values['담당 직원'] = '미배정';
      if (codeField && !values['업체코드']) values['업체코드'] = nextCode();
    }
    if (!row && key === 'records') {
      for (const f of editableOf(key)) if (f.type === 'date' && !values[f.name]) values[f.name] = today;
    }
    if (key === 'contracts') {
      const amtField = amountField('contracts');
      const seeded = (row?.items || []).map((i) => ({
        product: CONTRACT_PRODUCTS.includes(i.product) ? i.product : '기타',
        custom: CONTRACT_PRODUCTS.includes(i.product) ? '' : i.product,
        amount: i.amount ? String(i.amount) : '',
      }));
      if (!seeded.length && row && (row.props['상품'] || (amtField && row.props[amtField]))) {
        const legacy = Object.entries(NOTION_PRODUCT).find(([, v]) => v === row.props['상품'])?.[0]
          || row.props['상품'] || '';
        seeded.push({
          product: CONTRACT_PRODUCTS.includes(legacy) ? legacy : '기타',
          custom: CONTRACT_PRODUCTS.includes(legacy) ? '' : legacy,
          amount: amtField ? (row.props[amtField] || '') : '',
        });
      }
      values._items = seeded.length ? seeded : [{ product: '', custom: '', amount: '' }];
    }
    setForm({ key, id: row?.id || '', values, quick });
    setError('');
  };

  const submitForm = async (event) => {
    event.preventDefault();
    const { key } = form;
    const titleName = titleNameOf(key);
    if (titleName && !String(form.values[titleName] || '').trim()) {
      setError(`${titleName}을(를) 적으세요.`);
      return;
    }
    if (key === 'targets' && !form.id && titleName) {
      const dup = targets.find((r) => norm(companyName(r)) === norm(form.values[titleName]));
      if (dup && !window.confirm(`'${companyName(dup)}' 업체가 이미 등록돼 있습니다. 그래도 새로 등록할까요?`)) return;
    }
    const payload = { ...form.values };
    if (key === 'contracts') {
      const items = (form.values._items || []).map((i) => ({
        product: i.product === '기타' ? String(i.custom || '').trim() : i.product,
        amount: num(i.amount),
      })).filter((i) => i.product || i.amount);
      if (items.some((i) => !i.product)) { setError('상품별 금액의 상품명을 적으세요.'); return; }
      payload._items = items;
      const amtField = amountField('contracts');
      if (amtField) payload[amtField] = items.reduce((sum, i) => sum + i.amount, 0);
      const productField = schemaOf('contracts').find((f) => f.name === '상품');
      if (productField && items.length) {
        const mapped = NOTION_PRODUCT[items[0].product] || items[0].product;
        payload['상품'] = (productField.options || []).includes(mapped) ? mapped : '기타';
      }
    }
    setBusy(true); setError('');
    try {
      if (form.id) {
        await crmService.update(key, form.id, payload);
        setNotice('저장했습니다.');
      } else {
        const created = await crmService.add(key, payload);
        setNotice(form.quick ? '진행 기록을 추가했습니다.' : `${TAB_LABEL[key]}을(를) 추가했습니다.`);
        if (key === 'targets' && created?.id) openDetail(created.id);
      }
      setForm(null);
      load();
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const remove = async (key, row) => {
    const name = rowTitle(key, row);
    if (!window.confirm(`'${name}'을(를) 삭제할까요?\n노션 휴지통으로 이동하며, 노션에서 되돌릴 수 있습니다.`)) return;
    setBusy(true); setError('');
    try {
      await crmService.remove(key, row.id);
      if (detailId === row.id) closeDetail();
      if (form?.id === row.id) setForm(null);
      setNotice('삭제했습니다.');
      load();
    } catch (problem) {
      setError(problem?.message || '삭제하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const detail = detailId ? companyById[detailId] : null;
  useEffect(() => {
    if (!detail) { setDetailValues(null); return; }
    const values = {};
    for (const f of editableOf('targets')) {
      values[f.name] = f.type === 'relation' ? [...(detail.relations?.[f.name] || [])] : (detail.props[f.name] || '');
    }
    setDetailValues(values);
  }, [detailId, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveDetail = async (event) => {
    event.preventDefault();
    if (!detail || !detailValues) return;
    const titleName = titleNameOf('targets');
    if (titleName && !String(detailValues[titleName] || '').trim()) {
      setError(`${titleName}은(는) 비울 수 없습니다.`);
      return;
    }
    setBusy(true); setError('');
    try {
      await crmService.update('targets', detail.id, detailValues);
      setNotice('업체 정보를 저장했습니다.');
      load();
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const filtered = useMemo(() => {
    let list = [...rowsOf(tab)];
    const q = norm(search);
    if (q) {
      list = list.filter((r) => {
        const company = tab === 'targets' ? r : relatedCompany(r);
        const hay = Object.values(r.props).join(' ') + ` ${r.assignee?.label || ''} ${r.assignee?.loginId || ''}`
          + (company ? ` ${companyName(company)} ${companyCode(company)}` : '');
        return norm(hay).includes(q);
      });
    }
    if (tab === 'targets') {
      if (stageFilter) list = list.filter((r) => r.props['단계'] === stageFilter);
      if (ownerFilter) list = list.filter((r) => r.props['담당 직원'] === ownerFilter);
      if (dueFilter === 'overdue') list = list.filter((r) => dueOf(r) && dueOf(r) < today);
      if (dueFilter === 'today') list = list.filter((r) => dueOf(r) === today);
      if (dueFilter === 'week') list = list.filter((r) => dueOf(r) && dueOf(r) >= today && dueOf(r) <= weekEnd);
    }
    const titleName = titleNameOf(tab);
    const amt = amountField(tab);
    list.sort((a, b) => {
      if (sort === 'name') return String(a.props[titleName] || '').localeCompare(String(b.props[titleName] || ''), 'ko');
      if (sort === 'recent') return String(b.lastEdited || '').localeCompare(String(a.lastEdited || ''));
      if (sort === 'amount') return num(b.props[amt]) - num(a.props[amt]);
      const da = dueOf(a) || a.props['날짜']?.slice(0, 10) || '9999-12-31';
      const db = dueOf(b) || b.props['날짜']?.slice(0, 10) || '9999-12-31';
      return da.localeCompare(db);
    });
    return list;
  }, [data, tab, search, stageFilter, ownerFilter, dueFilter, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = () => {
    const cols = schemaOf(tab).map((f) => f.name);
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const cell = (row, col) => {
      const field = schemaOf(tab).find((f) => f.name === col);
      if (field?.type === 'relation') {
        const c = relatedCompany(row);
        return c ? companyName(c) : '';
      }
      return row.props[col] || '';
    };
    const head = tab === 'targets' && !cols.includes('업체코드') ? ['업체코드', ...cols] : cols;
    const lines = [head.map(esc).join(','), ...filtered.map((r) => head.map((c) => esc(c === '업체코드' ? companyCode(r) : cell(r, c))).join(','))];
    const blob = new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `영업관리-${tab}-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };


  const downloadTemplate = () => {
    const sample = '예시업체,경기 수원시,인테리어,http://example.co.kr,노후(HTTPS 없음),있음,https://blog.naver.com/example,031-000-0000,,,,"웹사이트 제작, 온라인·SNS 광고대행",리뉴얼,HTTPS 없음·공지 최종 2021년,http://example.co.kr,2026-12-19';
    const blob = new Blob([`\ufeff${IMPORT_COLS.join(',')}\r\n${sample}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = '타겟업체-업로드-양식.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const onImportFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(''); setNotice('');
    try {
      let table;
      if (/\.xlsx$/i.test(file.name)) {
        table = await parseXlsx(await file.arrayBuffer());
      } else {
        const buffer = await file.arrayBuffer();
        let text = new TextDecoder('utf-8').decode(buffer);
        if (text.includes('\ufffd')) text = new TextDecoder('euc-kr').decode(buffer);
        table = parseCsvText(text);
      }
      const rows = tableToImportRows(table);
      if (!rows.length) { setError('읽을 행이 없습니다. 양식 열을 확인해 주세요.'); return; }
      const seen = importDest === 'prospects'
        ? new Set(prospectList.map((r) => `${norm(r.row['업체명'])}|${String(r.row['전화'] || '').replace(/[^0-9]/g, '')}`))
        : new Set(targets.map((r) => `${norm(companyName(r))}|${phoneOf(r).replace(/[^0-9]/g, '')}`));
      const batchSeen = new Set();
      setImportRows(rows.map((row) => {
        const key = `${norm(row['업체명'])}|${row['전화'].replace(/[^0-9]/g, '')}`;
        const dup = seen.has(key) || batchSeen.has(key);
        batchSeen.add(key);
        const error = row['업체명'] ? '' : '업체명 없음';
        return { row, dup, error, include: !dup && !error };
      }));
    } catch (problem) {
      setError(problem?.message || '파일을 읽지 못했습니다.');
    }
  };

  const submitImport = async () => {
    const selected = (importRows || []).filter((r) => r.include && !r.error);
    if (!selected.length) { setError('등록할 행을 선택해 주세요.'); return; }
    setBusy(true); setError('');
    try {
      const result = importDest === 'prospects'
        ? await crmService.importProspects(selected.map((r) => r.row))
        : await crmService.importTargets(selected.map((r) => r.row));
      const failText = result.failed?.length
        ? ` 실패 ${result.failed.length}건(${result.failed.map((f) => `${f.name}: ${f.reason}`).join(' / ')})` : '';
      setNotice(`업로드 등록 ${result.created}건, 중복 건너뜀 ${result.skipped}건.${failText}`);
      setImportRows(null);
      load(); loadProspects();
    } catch (problem) {
      setError(problem?.message || '업로드 등록하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const importPanel = importRows && (
    <section className="gw-crm-panel" aria-label="업로드 미리보기">
      <h3>{importDest === 'prospects' ? '조사대상' : '업체관리'} 업로드 미리보기 {importRows.length}행</h3>
      <p className="gw-crm-small">중복(업체명+전화)과 업체명 없는 행은 기본으로 건너뜁니다. 등록할 행만 체크하세요.</p>
      <div className="gw-crm-import">
        <table>
          <thead><tr><th>등록</th><th>상태</th>{IMPORT_COLS.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {importRows.map((item, i) => (
              <tr key={i} className={item.error ? 'is-bad' : item.dup ? 'is-dup' : ''}>
                <td><input type="checkbox" checked={item.include} disabled={!!item.error}
                  onChange={(e) => setImportRows(importRows.map((r, j) => (j === i ? { ...r, include: e.target.checked } : r)))}
                  aria-label={`${item.row['업체명'] || i + 1}행 등록`} /></td>
                <td>{item.error || (item.dup ? '중복' : '신규')}</td>
                {IMPORT_COLS.map((c) => <td key={c} title={item.row[c]}>{item.row[c]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="gw-crm-btns">
        <button type="button" className="gw-crm-new" disabled={busy} onClick={submitImport}>
          선택한 {importRows.filter((r) => r.include && !r.error).length}건 등록
        </button>
        <button type="button" className="gw-crm-back" disabled={busy} onClick={() => setImportRows(null)}>취소</button>
      </div>
    </section>
  );

  const stageBadge = (stage) => stage ? (
    <span className="gw-crm-badge" style={{ background: STAGE_COLORS[stage] || '#475569' }}>{stage}</span>
  ) : null;

  const recentRecord = (companyId) => related('records', companyId)
    .sort((a, b) => String(b.props['날짜'] || b.lastEdited || '').localeCompare(String(a.props['날짜'] || a.lastEdited || '')))[0];

  const renderCompanyCard = (row) => {
    const due = dueOf(row);
    const phone = phoneOf(row);
    const rec = recentRecord(row.id);
    const amt = amountField('targets');
    return (
      <div
        key={row.id}
        className="gw-crm-company"
        role="button"
        tabIndex={0}
        aria-label={`${companyName(row)} 업체 페이지 열기`}
        onClick={() => openDetail(row.id)}
        onKeyDown={(e) => { if (e.key === 'Enter') openDetail(row.id); }}
      >
        <div className="gw-crm-company-top">
          <span className="gw-crm-code">{companyCode(row)}</span>
          <span className="gw-crm-name">{companyName(row)}</span>
          {stageBadge(row.props['단계'])}
        </div>
        <div className="gw-crm-line">
          {`담당 ${assigneeLabelOf(row)}`}
          {[row.props['업종'], row.props['관심 상품']].filter(Boolean).length
            ? ` · ${[row.props['업종'], row.props['관심 상품']].filter(Boolean).join(' · ')}` : ''}
        </div>
        <div className="gw-crm-line">
          다음 연락{' '}
          {due
            ? <b className={due < today ? 'gw-crm-due-over' : due === today ? 'gw-crm-due-today' : undefined}>{due}{due < today ? ' (지연)' : due === today ? ' (오늘)' : ''}</b>
            : '미정'}
          {row.props['다음 할 일'] ? ` · ${oneLine(row.props['다음 할 일'])}` : ''}
        </div>
        <div className="gw-crm-line">{rec ? `최근 기록: ${oneLine(rowTitle('records', rec))}` : '진행 기록 없음'}</div>
        <div className="gw-crm-card-foot">
          <span className="gw-crm-amount">{amt && row.props[amt] ? won(num(row.props[amt])) : ''}</span>
          {phone && (
            <a className="gw-crm-call" href={`tel:${phone.replace(/[^0-9+]/g, '')}`} onClick={(e) => e.stopPropagation()}>
              전화
            </a>
          )}
        </div>
      </div>
    );
  };

  const renderItemCard = (key, row) => {
    const company = relatedCompany(row);
    const amt = amountField(key);
    const sub = schemaOf(key)
      .filter((f) => f.type !== 'title' && f.type !== 'relation' && row.props[f.name])
      .slice(0, 3)
      .map((f) => `${f.name} ${f.type === 'date' ? String(row.props[f.name]).slice(0, 10) : oneLine(row.props[f.name])}`)
      .join(' · ');
    return (
      <div key={row.id} className="gw-crm-item">
        <div className="gw-crm-item-title">{rowTitle(key, row)}</div>
        <div className="gw-crm-item-sub">
          {company ? `${companyCode(company)} ${companyName(company)}` : '연결 업체 없음'}
          {amt && row.props[amt] ? ` · ${won(num(row.props[amt]))}` : ''}
        </div>
        {key === 'contracts' && row.items?.length > 0 && (
          <div className="gw-crm-item-sub">
            {row.items.map((i) => `${i.product} ${won(num(i.amount))}`).join(' · ')}
          </div>
        )}
        {sub && <div className="gw-crm-item-sub">{sub}</div>}
        <div className="gw-crm-item-btns">
          {company && <button type="button" onClick={() => openDetail(company.id)}>업체 보기</button>}
          {canEdit && <button type="button" onClick={() => openForm(key, row)}>수정</button>}
          {isAdmin && <button type="button" onClick={() => remove(key, row)}>삭제</button>}
        </div>
      </div>
    );
  };

  const formPanel = form && (
    <section ref={formRef} className="gw-crm-panel" style={{ scrollMarginTop: 72, outline: '2px solid #0f766e', outlineOffset: -2 }} aria-label={`${TAB_LABEL[form.key]} ${form.id ? '수정' : '추가'}`}>
      <h3>{form.quick ? '빠른 진행 기록' : `${TAB_LABEL[form.key]} ${form.id ? '수정' : '추가'}`}</h3>
      <form onSubmit={submitForm}>
        <div className="gw-crm-form">
          {editableOf(form.key)
            .filter((field) => form.key !== 'contracts'
              || (field.name !== '상품' && field.name !== amountField('contracts')))
            .map((field) => (
            <label key={field.name} className={field.type === 'rich_text' ? 'wide' : undefined}>
              {field.name}{field.type === 'title' ? ' *' : ''}{field.type === 'relation' ? ' (연결 업체)' : ''}
              <FieldInput
                field={field}
                value={form.values[field.name]}
                relationOptions={field.type === 'relation' ? relationOptions(field) : undefined}
                onChange={(name, value) => setForm((f) => ({ ...f, values: { ...f.values, [name]: value } }))}
              />
            </label>
            ))}
        </div>
        {form.key === 'contracts' && (() => {
          const items = form.values._items || [{ product: '', custom: '', amount: '' }];
          const setItems = (next) => setForm((f) => ({ ...f, values: { ...f.values, _items: next } }));
          const total = items.reduce((sum, i) => sum + num(i.amount), 0);
          const inputStyle = { width: '100%', minWidth: 0, boxSizing: 'border-box' };
          return (
            <fieldset style={{ border: '1px solid #cbd5e1', borderRadius: 10, padding: 10, margin: '10px 0', minWidth: 0 }}>
              <legend style={{ fontSize: 13, fontWeight: 700, padding: '0 4px' }}>상품별 계약 금액 (부가세 별도)</legend>
              {items.map((item, idx) => (
                <div key={idx} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr) auto', gap: 6, marginBottom: 6 }}>
                  <select aria-label={`상품 ${idx + 1}`} style={inputStyle} value={item.product}
                    onChange={(e) => setItems(items.map((v, j) => (j === idx ? { ...v, product: e.target.value } : v)))}>
                    <option value="">상품 선택</option>
                    {CONTRACT_PRODUCTS.map((o) => <option key={o} value={o}>{o === '기타' ? '기타 (직접 입력)' : o}</option>)}
                  </select>
                  <input aria-label={`금액 ${idx + 1}`} style={inputStyle} type="number" inputMode="numeric" min="0"
                    placeholder="금액(원)" value={item.amount}
                    onChange={(e) => setItems(items.map((v, j) => (j === idx ? { ...v, amount: e.target.value } : v)))} />
                  <button type="button" className="gw-secondary-button" disabled={items.length <= 1}
                    onClick={() => setItems(items.filter((_, j) => j !== idx))}>삭제</button>
                  {item.product === '기타' && (
                    <input aria-label={`기타 상품명 ${idx + 1}`} style={{ ...inputStyle, gridColumn: '1 / -1' }}
                      placeholder="상품명을 직접 적으세요" value={item.custom || ''}
                      onChange={(e) => setItems(items.map((v, j) => (j === idx ? { ...v, custom: e.target.value } : v)))} />
                  )}
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="gw-secondary-button"
                  onClick={() => setItems([...items, { product: '', custom: '', amount: '' }])}>+ 상품 추가</button>
                <b>계약 총액 {won(total)}</b>
              </div>
              <p className="gw-crm-small" style={{ margin: '6px 0 0' }}>합계가 계약 금액으로 자동 저장됩니다.</p>
            </fieldset>
          );
        })()}
        <div className="gw-crm-btns">
          <button type="submit" className="gw-primary-button" disabled={busy}>{form.id ? '저장' : '추가'}</button>
          <button type="button" className="gw-secondary-button" onClick={() => setForm(null)}>취소</button>
        </div>
      </form>
    </section>
  );

  const renderDetail = () => {
    if (!detail) return null;
    const records = related('records', detail.id)
      .sort((a, b) => String(b.props['날짜'] || b.lastEdited || '').localeCompare(String(a.props['날짜'] || a.lastEdited || '')));
    const contracts = related('contracts', detail.id);
    const contractAmt = amountField('contracts');
    const contractTotal = contractAmt ? contracts.reduce((s, r) => s + num(r.props[contractAmt]), 0) : 0;
    const flowStages = stages.filter((s) => s !== '보류' && s !== '실패');
    const stageIdx = flowStages.indexOf(detail.props['단계']);
    const progress = stageIdx >= 0 ? Math.round(((stageIdx + 1) / flowStages.length) * 100) : 0;
    const phone = phoneOf(detail);
    const email = emailOf(detail);
    return (
      <>
        <button type="button" className="gw-crm-back" onClick={backToList}>← 업체관리</button>
        <section className="gw-crm-panel" aria-label="업체 페이지">
          <div className="gw-crm-company-top">
            <span className="gw-crm-code">{companyCode(detail)}</span>
            <h2 style={{ flex: 1, minWidth: 0 }}>{companyName(detail)}</h2>
            {stageBadge(detail.props['단계'])}
          </div>
          <div className="gw-crm-progress" aria-label={`진행 ${progress}%`}><i style={{ width: `${progress}%` }} /></div>
          <div className="gw-crm-small">{detail.props['단계'] || '단계 미정'} · 진행 {progress}%</div>
          <div className="gw-crm-summary">
            <div><span>진행 기록</span><b>{records.length}건</b></div>
            <div><span>계약</span><b>{contracts.length}건{contractTotal ? ` · ${won(contractTotal)}` : ''}</b></div>
            <div><span>다음 연락일</span><b className={dueOf(detail) && dueOf(detail) < today ? 'gw-crm-due-over' : undefined}>{dueOf(detail) || '미정'}</b></div>
            <div><span>담당</span><b>{assigneeLabelOf(detail)}</b></div>
          </div>
          <div className="gw-crm-btns">
            {phone && <a className="gw-crm-call" href={`tel:${phone.replace(/[^0-9+]/g, '')}`}>전화 {phone}</a>}
            {email && <a className="gw-secondary-button" href={`mailto:${email}`}>메일</a>}
            {canEdit && <button type="button" className="gw-primary-button" onClick={() => openForm('records', null, relationPreset('records', detail.id), true)}>진행 기록 추가</button>}
            {canEdit && <button type="button" className="gw-secondary-button" onClick={() => openForm('contracts', null, relationPreset('contracts', detail.id))}>계약 추가</button>}
          </div>
        </section>

        {formPanel}

        {isAdmin && (
          <section className="gw-crm-panel" aria-label="담당자 할당">
            <h3>담당자 할당</h3>
            <div className="gw-crm-form">
              <label>담당 아이디
                <select
                  value={detail.assignee?.id || ''}
                  disabled={busy}
                  onChange={async (e) => {
                    setBusy(true); setError('');
                    try {
                      await crmService.setAssignee(detail.id, e.target.value || null);
                      setNotice(e.target.value ? '담당자를 할당했습니다.' : '담당자 할당을 해제했습니다.');
                      load();
                    } catch (problem) { setError(problem?.message || '할당하지 못했습니다.'); }
                    finally { setBusy(false); }
                  }}
                >
                  <option value="">미할당</option>
                  {(perm?.members || []).map((m) => (
                    <option key={m.id} value={m.id}>{m.label} · {ROLE_LABEL[m.role] || m.role}</option>
                  ))}
                </select>
              </label>
            </div>
            <p className="gw-crm-small">할당된 임직원은 자기 업체만 보고 편집할 수 있습니다.</p>
          </section>
        )}

        <section className="gw-crm-panel" aria-label="업체 기본정보">
          <h3>기본정보</h3>
          {detailValues && (
            <form onSubmit={saveDetail}>
              <fieldset disabled={!canEdit} style={{ border: 0, margin: 0, padding: 0 }}>
              <div className="gw-crm-form">
                {editableOf('targets').map((field) => (
                  <label key={field.name} className={field.type === 'rich_text' ? 'wide' : undefined}>
                    {field.name}{field.type === 'title' ? ' *' : ''}
                    <FieldInput
                      field={field}
                      value={detailValues[field.name]}
                      relationOptions={field.type === 'relation' ? relationOptions(field) : undefined}
                      onChange={(name, value) => setDetailValues((v) => ({ ...v, [name]: value }))}
                    />
                  </label>
                ))}
              </div>
              </fieldset>
              <div className="gw-crm-btns">
                {canEdit && <button type="submit" className="gw-primary-button" disabled={busy}>저장</button>}
                {isAdmin && <button type="button" className="gw-crm-danger" disabled={busy} onClick={() => remove('targets', detail)}>업체 삭제</button>}
              </div>
            </form>
          )}
        </section>

        <section className="gw-crm-panel" aria-label="진행 기록">
          <h3>진행 기록 {records.length}건</h3>
          <div className="gw-crm-timeline">
            {records.map((r) => renderItemCard('records', r))}
            {!records.length && <div className="gw-crm-empty">아직 진행 기록이 없습니다.</div>}
          </div>
        </section>

        <section className="gw-crm-panel" aria-label="계약">
          <h3>계약 {contracts.length}건{contractTotal ? ` · ${won(contractTotal)}` : ''}</h3>
          <div className="gw-crm-timeline">
            {contracts.map((r) => renderItemCard('contracts', r))}
            {!contracts.length && <div className="gw-crm-empty">아직 계약이 없습니다.</div>}
          </div>
        </section>
      </>
    );
  };

  const stat = (label, value, onClick, active, alert) => (
    <button type="button" className={`gw-crm-stat${active ? ' is-on' : ''}${alert ? ' is-alert' : ''}`} onClick={onClick}>
      <span>{label}</span><b>{value}</b>
    </button>
  );
  const goTargets = (due) => { setTab('targets'); setView('targets'); closeDetail(); setDueFilter(due); };
  const goView = (v) => { closeDetail(); setForm(null); setView(v); if (!['dashboard', 'perm', 'prospects'].includes(v)) setTab(v); };

  // ---- 차트 계산 (권한 범위 안 데이터만 사용) ----
  const targetAmt = amountField('targets');
  const contractAmtField = amountField('contracts');
  const stageRows = stages.map((stage) => {
    const list = dashTargets.filter((r) => r.props['단계'] === stage);
    return {
      stage,
      count: list.length,
      amount: targetAmt ? list.reduce((sum, r) => sum + num(r.props[targetAmt]), 0) : 0,
      color: STAGE_COLORS[stage] || '#475569',
    };
  });
  const unknownStage = dashTargets.filter((r) => !stages.includes(r.props['단계']));
  if (unknownStage.length) {
    stageRows.push({
      stage: '단계 미지정',
      count: unknownStage.length,
      amount: targetAmt ? unknownStage.reduce((sum, r) => sum + num(r.props[targetAmt]), 0) : 0,
      color: '#94a3b8',
      unknown: true,
    });
  }
  const maxStageCount = Math.max(1, ...stageRows.map((r) => r.count));
  const maxStageAmount = Math.max(1, ...stageRows.map((r) => r.amount));
  const assigneeMap = new Map();
  for (const r of dashTargets) {
    const label = assigneeLabelOf(r);
    const cur = assigneeMap.get(label) || { label, count: 0, amount: 0, stages: {}, today: 0, overdue: 0 };
    cur.count += 1;
    if (targetAmt) cur.amount += num(r.props[targetAmt]);
    const stage = stages.includes(r.props['단계']) ? r.props['단계'] : '단계 미지정';
    cur.stages[stage] = (cur.stages[stage] || 0) + 1;
    if (dueOf(r) === today) cur.today += 1;
    if (dueOf(r) && dueOf(r) < today) cur.overdue += 1;
    assigneeMap.set(label, cur);
  }
  const assigneeRows = [...assigneeMap.values()].sort((a, b) => b.count - a.count || b.amount - a.amount);
  const maxAssigneeCount = Math.max(1, ...assigneeRows.map((r) => r.count));
  const dueBuckets = [
    { key: 'overdue', label: '지연', color: '#dc2626', count: overdue.length },
    { key: 'today', label: '오늘', color: '#d97706', count: dueToday.length },
    { key: 'week', label: '이번 주', color: '#2563eb', count: dashTargets.filter((r) => dueOf(r) > today && dueOf(r) <= weekEnd).length },
    { key: 'later', label: '이후', color: '#16a34a', count: dashTargets.filter((r) => dueOf(r) > weekEnd).length },
    { key: 'none', label: '미정', color: '#cbd5e1', count: dashTargets.filter((r) => !dueOf(r)).length },
  ];
  const dueTotal = dueBuckets.reduce((sum, b) => sum + b.count, 0);
  let donutAcc = 0;
  const donutSegments = dueBuckets.filter((b) => b.count > 0).map((b) => {
    const frac = dueTotal ? b.count / dueTotal : 0;
    const seg = { ...b, dash: `${frac * 100} ${100 - frac * 100}`, offset: 25 - donutAcc * 100 };
    donutAcc += frac;
    return seg;
  });
  const contractDateField = schemaOf('contracts').find((f) => f.type === 'date' && /계약|날짜|일자|체결/.test(f.name))?.name
    || schemaOf('contracts').find((f) => f.type === 'date')?.name;
  const contractDateOf = (r) => String((contractDateField && r.props[contractDateField]) || r.createdTime || r.lastEdited || '').slice(0, 10);
  const monthRows = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - (5 - i));
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const list = dashContracts.filter((r) => contractDateOf(r).slice(0, 7) === key);
    return {
      key,
      label: `${d.getMonth() + 1}월`,
      count: list.length,
      amount: contractAmtField ? list.reduce((sum, r) => sum + num(r.props[contractAmtField]), 0) : 0,
    };
  });
  const maxMonthCount = Math.max(1, ...monthRows.map((r) => r.count));
  const recentRecords = [...dashRecords]
    .sort((a, b) => String(b.props['날짜'] || b.lastEdited || '').localeCompare(String(a.props['날짜'] || a.lastEdited || '')))
    .slice(0, 5);
  const shortWon = (n) => (n >= 100000000 ? `${(n / 100000000).toFixed(1)}억` : n >= 10000 ? `${Math.round(n / 10000).toLocaleString('ko-KR')}만` : won(n));

  const barRow = (label, value, max, color, valueText, onClick, active) => {
    const inner = (
      <>
        <span className="lb" title={label}>{label}</span>
        <span className="gw-crm-bar-track"><i className="gw-crm-bar-fill" style={{ width: `${max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0}%`, background: color }} /></span>
        <span className="vl">{valueText}</span>
      </>
    );
    return onClick ? (
      <button key={label} type="button" className={`gw-crm-bar-row${active ? ' is-on' : ''}`} onClick={onClick}>{inner}</button>
    ) : (
      <div key={label} className="gw-crm-bar-row">{inner}</div>
    );
  };

  const dashboard = (
    <>
      <div className="gw-crm-dash">
        {stat('전체 업체', `${dashTargets.length}곳`, () => { goTargets(''); setStageFilter(''); }, !dueFilter && !stageFilter)}
        {stat('연락 지연', `${overdue.length}곳`, () => goTargets('overdue'), dueFilter === 'overdue', overdue.length > 0)}
        {stat('오늘 연락', `${dueToday.length}곳`, () => goTargets('today'), dueFilter === 'today')}
        {stat('이번 주 연락', `${dueWeek.length}곳`, () => goTargets('week'), dueFilter === 'week')}
        {stat('예상 금액', won(expectedSum), () => { goTargets(''); setSort('amount'); }, false)}
        {stat('계약', `${dashContracts.length}건 · ${won(contractSum)}`, () => goView('contracts'), false)}
        {stat('계약 완료율', `${doneRate}% (${doneCount}곳)`, () => { goTargets(''); setStageFilter('계약 완료'); }, stageFilter === '계약 완료')}
      </div>
      {excludedCount > 0 && (
        <p style={{ margin: '4px 2px 10px', fontSize: 12, color: '#64748b' }}>예시·테스트 데이터와 계약 상태가 없는 건 {excludedCount}건은 집계에서 제외했습니다.</p>
      )}
      <div className="gw-crm-charts">
        <section className="gw-crm-chart" aria-label="단계별 업체 수">
          <h3>단계별 업체 수 · 전체 {dashTargets.length}곳</h3>
          {dashTargets.length ? stageRows.map((r) => barRow(r.stage, r.count, maxStageCount, r.color, `${r.count}곳`,
            r.unknown ? null : () => { goTargets(''); setStageFilter(stageFilter === r.stage ? '' : r.stage); }, stageFilter === r.stage))
            : <div className="gw-crm-chart-empty">업체가 없습니다.</div>}
        </section>
        <section className="gw-crm-chart" aria-label="단계별 예상 금액">
          <h3>단계별 예상 금액 · 합계 {shortWon(expectedSum)}</h3>
          {expectedSum > 0 ? stageRows.map((r) => barRow(r.stage, r.amount, maxStageAmount, r.color, shortWon(r.amount)))
            : <div className="gw-crm-chart-empty">예상 금액이 없습니다.</div>}
        </section>
        <section className="gw-crm-chart" aria-label="담당자별 진행현황">
          <h3>담당자별 진행현황 · 전체 {dashTargets.length}곳 · {shortWon(expectedSum)}</h3>
          {assigneeRows.length ? assigneeRows.map((r) => (
            <div key={r.label} className="gw-crm-asg">
              <div className="gw-crm-asg-head">
                <b title={r.label}>{r.label}</b>
                <span>{r.count}곳 · {shortWon(r.amount)}</span>
              </div>
              <span className="gw-crm-bar-track"><i className="gw-crm-bar-fill" style={{ width: `${maxAssigneeCount > 0 ? Math.min(100, Math.max(0, (r.count / maxAssigneeCount) * 100)) : 0}%`, background: r.label === '미할당' ? '#94a3b8' : '#2563eb' }} /></span>
              <div className="gw-crm-asg-meta">
                {[...stages, '단계 미지정'].filter((s) => r.stages[s]).map((s) => (
                  <span key={s} className="tag"><i style={{ background: STAGE_COLORS[s] || '#94a3b8' }} />{s} {r.stages[s]}</span>
                ))}
                <span className="tag today">오늘 {r.today}</span>
                <span className="tag over">지연 {r.overdue}</span>
              </div>
            </div>
          )) : <div className="gw-crm-chart-empty">업체가 없습니다.</div>}
        </section>
        <section className="gw-crm-chart" aria-label="연락 일정">
          <h3>연락 일정</h3>
          {dueTotal ? (
            <div className="gw-crm-donut-wrap">
              <svg viewBox="0 0 42 42" width="92" height="92" role="img" aria-label="연락 일정 도넛 차트">
                <circle cx="21" cy="21" r="15.915" fill="none" stroke="#eef2f7" strokeWidth="6" />
                {donutSegments.map((seg) => (
                  <circle key={seg.key} cx="21" cy="21" r="15.915" fill="none" stroke={seg.color} strokeWidth="6"
                    strokeDasharray={seg.dash} strokeDashoffset={seg.offset} />
                ))}
                <text x="21" y="20" textAnchor="middle" fontSize="7" fontWeight="800" fill="#1e293b">{dueTotal}</text>
                <text x="21" y="26" textAnchor="middle" fontSize="4" fill="#64748b">업체</text>
              </svg>
              <div className="gw-crm-legend">
                {dueBuckets.map((b) => (
                  <button key={b.key} type="button"
                    onClick={() => { if (['overdue', 'today', 'week'].includes(b.key)) goTargets(b.key === 'week' ? 'week' : b.key); else goTargets(''); }}>
                    <i style={{ background: b.color }} />{b.label}<b>{b.count}곳</b>
                  </button>
                ))}
              </div>
            </div>
          ) : <div className="gw-crm-chart-empty">업체가 없습니다.</div>}
        </section>
        <section className="gw-crm-chart" aria-label="월별 계약">
          <h3>월별 계약 (최근 6개월)</h3>
          {dashContracts.length ? (
            <div className="gw-crm-months">
              {monthRows.map((r) => (
                <div key={r.key} className="gw-crm-month" title={`${r.key} ${r.count}건 · ${won(r.amount)}`}>
                  <span className="mv">{r.count}건</span>
                  <span className="mb" style={{ height: `${Math.max(3, Math.round((r.count / maxMonthCount) * 58))}px` }} />
                  <span className="ml">{r.label}</span>
                </div>
              ))}
            </div>
          ) : <div className="gw-crm-chart-empty">계약이 없습니다.</div>}
        </section>
        <section className="gw-crm-chart" aria-label="최근 진행 기록">
          <h3>최근 진행 기록</h3>
          {recentRecords.length ? (
            <div className="gw-crm-recent">
              {recentRecords.map((r) => {
                const company = relatedCompany(r);
                return (
                  <button key={r.id} type="button" onClick={() => (company ? openDetail(company.id) : goView('records'))}>
                    <span className="rd">{String(r.props['날짜'] || r.lastEdited || '').slice(5, 10) || '-'}</span>
                    <span className="rt">{oneLine(rowTitle('records', r))}</span>
                    <span className="rc">{company ? companyName(company) : ''}</span>
                  </button>
                );
              })}
            </div>
          ) : <div className="gw-crm-chart-empty">진행 기록이 없습니다.</div>}
        </section>
      </div>
    </>
  );

  const permPanel = isAdmin && (
    <section className="gw-crm-panel" aria-label="권한 설정">
      <h3>권한 설정</h3>
      <div className="gw-crm-timeline">
        {(perm?.members || []).map((m) => (
          <div key={m.id} className="gw-crm-item">
            <div className="gw-crm-item-title">{m.label}</div>
            <div className="gw-crm-item-sub">{m.loginId} · {ROLE_LABEL[m.role] || m.role}</div>
            {m.loginId === 'sk' || m.loginId === 'hk' ? (
              <p className="gw-crm-small">{m.role === 'super' ? '수퍼어드민' : '어드민'}으로 고정입니다.</p>
            ) : (
              <div className="gw-crm-form" style={{ marginTop: 8 }}>
                <label>역할
                  <select
                    value={m.role}
                    disabled={busy}
                    onChange={async (e) => {
                      setBusy(true); setError('');
                      try {
                        await crmService.setRole(m.id, e.target.value);
                        setNotice(`${m.label} 역할을 ${ROLE_LABEL[e.target.value]}(으)로 바꿨습니다.`);
                        setPerm(await crmService.me());
                      } catch (problem) { setError(problem?.message || '역할을 바꾸지 못했습니다.'); }
                      finally { setBusy(false); }
                    }}
                  >
                    <option value="admin">관리자</option>
                    <option value="member">임직원</option>
                    <option value="viewer">조회만</option>
                  </select>
                </label>
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="gw-crm-small">기본값은 임직원입니다. 업체 등록과 조사대상 등록·넘기기는 로그인한 전 직원이 할 수 있습니다. 임직원은 자기에게 할당된 업체만 보고 편집합니다.</p>
    </section>
  );


  // ---- 조사대상 ----
  const prospectList = prospects || [];
  const prospectOpen = prospectList.filter((r) => r.status === '조사중');
  const filteredProspects = prospectList.filter((r) => {
    if (prospectStatus && r.status !== prospectStatus) return false;
    const q = norm(prospectSearch);
    if (!q) return true;
    return norm(Object.values(r.row).join(' ') + ` ${r.createdByLabel || ''}`).includes(q);
  });
  const toggleProspect = (id, on) => setProspectChecked((prev) => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const checkedOpen = filteredProspects.filter((r) => r.status === '조사중' && prospectChecked.has(r.id));
  const transferChecked = async () => {
    if (!checkedOpen.length) { setError('업체관리로 넘길 업체를 왼쪽에서 체크해 주세요.'); return; }
    if (!window.confirm(`체크한 ${checkedOpen.length}곳을 업체관리로 넘길까요?`)) return;
    setBusy(true); setError('');
    try {
      const result = await crmService.transferProspects(checkedOpen.map((r) => r.id));
      const failText = result.failed?.length
        ? ` 못 넘긴 ${result.failed.length}건(${result.failed.map((f) => `${f.name}: ${f.reason}`).join(' / ')})` : '';
      setNotice(`업체관리로 ${result.transferred}곳 넘겼습니다.${result.skipped ? ` 건너뜀 ${result.skipped}건.` : ''}${failText}`);
      setProspectChecked(new Set());
      load(); loadProspects();
    } catch (problem) {
      setError(problem?.message || '업체관리로 넘기지 못했습니다.');
    } finally { setBusy(false); }
  };
  const submitProspectForm = async (event) => {
    event.preventDefault();
    const companyName = String(prospectForm.values['업체명'] || '').trim();
    if (!companyName) { setError('업체명을 적으세요.'); return; }
    setBusy(true); setError('');
    try {
      const payload = {
        ...prospectForm.values,
        assigneeUserId: prospectForm.assigneeUserId || '',
      };
      const res = prospectForm.id
        ? await crmService.updateProspect(prospectForm.id, payload)
        : await crmService.addProspect(payload);
      if (res?.transferred) {
        setNotice(`'${companyName}'에 담당자(${res.assigneeLabel || '배정됨'})를 배정하고 업체관리로 넘겼습니다.`);
        setProspectForm(null);
        load(); loadProspects();
      } else if (res?.transferError) {
        setNotice(`조사대상은 저장했지만 업체관리로 넘기지 못했습니다: ${res.transferError}`);
        setProspectForm(null);
        loadProspects();
      } else {
        setNotice(prospectForm.id ? '조사대상을 저장했습니다.' : '조사대상에 등록했습니다.');
        setProspectForm(null);
        loadProspects();
      }
    } catch (problem) {
      setError(problem?.message || '조사대상을 저장하지 못했습니다.');
    } finally { setBusy(false); }
  };
  const setProspectStatusOf = async (row, status) => {
    setBusy(true); setError('');
    try {
      await crmService.updateProspect(row.id, { ...row.row, status });
      setNotice(status === '제외' ? '조사대상에서 제외했습니다.' : '다시 조사중으로 바꿨습니다.');
      loadProspects();
    } catch (problem) {
      setError(problem?.message || '상태를 바꾸지 못했습니다.');
    } finally { setBusy(false); }
  };
  const removeProspect = async (row) => {
    if (!window.confirm(`'${row.row['업체명']}' 조사대상을 삭제할까요?`)) return;
    setBusy(true); setError('');
    try {
      await crmService.removeProspect(row.id);
      setNotice('조사대상을 삭제했습니다.');
      loadProspects();
    } catch (problem) {
      setError(problem?.message || '삭제하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const assignableMembers = (perm?.members?.length ? perm.members : (perm?.me?.id ? [perm.me] : []));

  useEffect(() => {
    if (!prospectForm) return;
    const onKey = (e) => { if (e.key === 'Escape' && !busy) setProspectForm(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prospectForm, busy]);

  const prospectsView = (
    <>
      <p className="gw-crm-small" style={{ margin: '0 0 8px' }}>
        업체관리에 등록하기 전 조사대상 타겟업체 목록입니다. 왼쪽에 체크하고 넘기거나, 각 행의 작업 팝업에서 영업 담당자를 배정해 저장하면 바로 업체관리로 넘어갑니다.
      </p>
      {prospectForm && (
        <div
          className="gw-crm-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={prospectForm.id ? '조사대상 작업' : '조사대상 등록'}
          onClick={(e) => { if (e.target === e.currentTarget && !busy) setProspectForm(null); }}
        >
          <section className="gw-crm-modal-box">
            <div className="gw-crm-modal-head">
              <h3>{prospectForm.id ? '조사대상 작업' : '조사대상 등록'}</h3>
              <button type="button" className="gw-crm-modal-close" disabled={busy} onClick={() => setProspectForm(null)} aria-label="팝업 닫기">×</button>
            </div>
            <div className="gw-crm-modal-body">
              <form onSubmit={submitProspectForm}>
                <div className="gw-crm-form">
                  {IMPORT_COLS.map((col) => (
                    <label key={col} className={['근거', '출처', '제안 상품'].includes(col) ? 'wide' : undefined}>
                      {col}{col === '업체명' ? ' *' : ''}
                      {col === '블로그 유/무' ? (
                        <select value={prospectForm.values[col] || ''}
                          onChange={(e) => setProspectForm((f) => ({ ...f, values: { ...f.values, [col]: e.target.value, ...(e.target.value === '없음' ? { '블로그 주소': '' } : {}) } }))}>
                          <option value="">미확인</option>
                          <option value="있음">있음</option>
                          <option value="없음">없음</option>
                        </select>
                      ) : col === '제안 상품' ? (
                        <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', paddingTop: 4 }}>
                          {SUGGESTED_PRODUCTS.map((prod) => {
                            const picked = String(prospectForm.values[col] || '').split(',').map((v) => v.trim()).includes(prod);
                            return (
                              <label key={prod} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 400 }}>
                                <input type="checkbox" checked={picked} style={{ width: 16, height: 16 }}
                                  onChange={(e) => setProspectForm((f) => {
                                    const cur = String(f.values[col] || '').split(',').map((v) => v.trim()).filter(Boolean);
                                    const next = e.target.checked ? [...new Set([...cur, prod])] : cur.filter((v) => v !== prod);
                                    return { ...f, values: { ...f.values, [col]: next.join(', ') } };
                                  })} />
                                {prod}
                              </label>
                            );
                          })}
                        </span>
                      ) : ['근거', '출처', '홈페이지 상태'].includes(col) ? (
                        <textarea rows={2} value={prospectForm.values[col] || ''} placeholder={col}
                          onChange={(e) => setProspectForm((f) => ({ ...f, values: { ...f.values, [col]: e.target.value } }))} />
                      ) : (
                        <input type={col === '확인일' ? 'date' : col === '이메일' ? 'email' : ['전화', '휴대폰'].includes(col) ? 'tel' : 'text'}
                          value={prospectForm.values[col] || ''}
                          placeholder={col === '휴대폰' ? '공개된 대표 휴대폰만' : col === '블로그 주소' ? 'https://blog.naver.com/…' : col}
                          onChange={(e) => setProspectForm((f) => ({ ...f, values: { ...f.values, [col]: e.target.value, ...(col === '블로그 주소' && e.target.value.trim() ? { '블로그 유/무': '있음' } : {}) } }))} />
                      )}
                    </label>
                  ))}
                  {assignableMembers.length > 0 && (
                    <label>
                      영업 담당자 배정 (선택 시 업체관리로 이동)
                      <select
                        value={prospectForm.assigneeUserId || ''}
                        disabled={busy}
                        onChange={(e) => setProspectForm((f) => ({ ...f, assigneeUserId: e.target.value }))}
                      >
                        <option value="">배정 안 함 (조사대상 유지)</option>
                        {assignableMembers.map((m) => (
                          <option key={m.id} value={m.id}>{m.label} · {ROLE_LABEL[m.role] || m.role}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                <div className="gw-crm-btns">
                  <button type="submit" className="gw-primary-button" disabled={busy}>
                    {prospectForm.assigneeUserId ? '저장 후 업체관리로 넘기기' : (prospectForm.id ? '저장' : '조사대상 등록')}
                  </button>
                  <button type="button" className="gw-secondary-button" disabled={busy} onClick={() => setProspectForm(null)}>취소</button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}
      {importDest === 'prospects' && importPanel}
      <div className="gw-crm-tools">
        <button type="button" className="gw-crm-new" disabled={busy} onClick={transferChecked}>
          체크한 {checkedOpen.length}곳 업체관리로 넘기기
        </button>
        <button type="button" className="gw-crm-back" style={{ margin: 0 }}
          onClick={() => setProspectForm({ id: '', assigneeUserId: '', values: Object.fromEntries(IMPORT_COLS.map((c) => [c, c === '확인일' ? today : ''])) })}>
          + 조사대상 등록
        </button>
        <button type="button" className="gw-crm-back" style={{ margin: 0 }}
          onClick={() => { setImportDest('prospects'); importFileRef.current?.click(); }}>CSV·엑셀 업로드</button>
        <button type="button" className="gw-crm-back" style={{ margin: 0 }} onClick={downloadTemplate}>양식 다운로드</button>
        <input type="search" value={prospectSearch} onChange={(e) => setProspectSearch(e.target.value)}
          placeholder="업체명·지역·업종·전화·휴대폰·블로그·제안 상품 검색" aria-label="조사대상 검색" />
        <select value={prospectStatus} onChange={(e) => setProspectStatus(e.target.value)} aria-label="조사대상 상태 필터">
          <option value="">상태 전체</option>
          <option value="조사중">조사중</option>
          <option value="업체관리로 넘김">업체관리로 넘김</option>
          <option value="제외">제외</option>
        </select>
        <span className="gw-crm-small">조사중 {prospectOpen.length}곳 · 전체 {prospectList.length}곳</span>
      </div>
      {!prospects && <div className="gw-crm-empty">불러오는 중…</div>}
      {prospects && filteredProspects.length === 0 && (
        <div className="gw-crm-empty">조사대상이 없습니다. 등록하거나 CSV·엑셀로 올려 주세요.</div>
      )}
      {filteredProspects.length > 0 && (
        <div className="gw-sales-prospects">
          <table>
            <thead>
              <tr>
                <th>
                  <input type="checkbox" aria-label="조사중 업체 모두 체크"
                    checked={filteredProspects.some((r) => r.status === '조사중')
                      && filteredProspects.filter((r) => r.status === '조사중').every((r) => prospectChecked.has(r.id))}
                    onChange={(e) => setProspectChecked((prev) => {
                      const next = new Set(prev);
                      for (const r of filteredProspects.filter((x) => x.status === '조사중')) {
                        if (e.target.checked) next.add(r.id); else next.delete(r.id);
                      }
                      return next;
                    })} />
                </th>
                <th>업체명</th><th>지역 · 업종</th><th>홈페이지 · 블로그</th><th>전화 · 휴대폰</th>
                <th>제안 상품 · 서비스 · 근거</th><th>상태</th><th>관리</th>
              </tr>
            </thead>
            <tbody>
              {filteredProspects.map((r) => (
                <tr key={r.id} className={r.status === '업체관리로 넘김' ? 'is-done' : r.status === '제외' ? 'is-excluded' : ''}>
                  <td>
                    <input type="checkbox" disabled={r.status !== '조사중'}
                      checked={prospectChecked.has(r.id)}
                      onChange={(e) => toggleProspect(r.id, e.target.checked)}
                      aria-label={`${r.row['업체명']} 업체관리로 넘기기 체크`} />
                  </td>
                  <td>
                    <span className="gw-sales-name">{r.row['업체명']}</span>
                    {r.row['담당자'] && <div className="gw-sales-sub">담당자 {r.row['담당자']}</div>}
                    {r.createdByLabel && <div className="gw-sales-sub">등록 {r.createdByLabel}</div>}
                  </td>
                  <td>{[r.row['지역'], r.row['업종']].filter(Boolean).join(' · ') || '-'}</td>
                  <td>
                    {r.row['홈페이지'] && r.row['홈페이지'] !== '없음'
                      ? <a href={r.row['홈페이지'].startsWith('http') ? r.row['홈페이지'] : `https://${r.row['홈페이지']}`} target="_blank" rel="noreferrer">{r.row['홈페이지']}</a>
                      : (r.row['홈페이지'] || '-')}
                    {r.row['홈페이지 상태'] && <div className="gw-sales-sub">{r.row['홈페이지 상태']}</div>}
                    <div className="gw-sales-sub">
                      블로그 {r.row['블로그 주소']
                        ? <a href={r.row['블로그 주소'].startsWith('http') ? r.row['블로그 주소'] : `https://${r.row['블로그 주소']}`} target="_blank" rel="noreferrer">{r.row['블로그 주소']}</a>
                        : (r.row['블로그 유/무'] || '미확인')}
                    </div>
                  </td>
                  <td>
                    {r.row['전화'] || '-'}
                    {r.row['휴대폰'] && <div className="gw-sales-sub">휴대폰 {r.row['휴대폰']}</div>}
                    {r.row['이메일'] && <div className="gw-sales-sub">{r.row['이메일']}</div>}
                  </td>
                  <td>
                    {r.row['제안 상품'] && <div><b>{r.row['제안 상품']}</b></div>}
                    {r.row['제안 서비스'] || (r.row['제안 상품'] ? '' : '-')}
                    {r.row['근거'] && <div className="gw-sales-sub">{oneLine(r.row['근거'])}</div>}
                    {(r.row['출처'] || r.row['확인일']) && (
                      <div className="gw-sales-sub">{[r.row['출처'], r.row['확인일']].filter(Boolean).join(' · ')}</div>
                    )}
                  </td>
                  <td>
                    <span className={`gw-sales-status${r.status === '업체관리로 넘김' ? ' is-done' : r.status === '제외' ? ' is-excluded' : ''}`}>{r.status}</span>
                  </td>
                  <td>
                    <div className="gw-sales-rowbtns">
                      {r.status === '업체관리로 넘김' && r.companyId && companyById[r.companyId] && (
                        <button type="button" onClick={() => openDetail(r.companyId)}>업체 보기</button>
                      )}
                      {r.status !== '업체관리로 넘김' && (
                        <button type="button" disabled={busy}
                          onClick={() => setProspectForm({ id: r.id, assigneeUserId: '', values: { ...r.row } })}>작업</button>
                      )}
                      {r.status === '조사중' && (
                        <button type="button" disabled={busy} onClick={() => setProspectStatusOf(r, '제외')}>제외</button>
                      )}
                      {r.status === '제외' && (
                        <button type="button" disabled={busy} onClick={() => setProspectStatusOf(r, '조사중')}>조사중으로</button>
                      )}
                      <button type="button" disabled={busy} onClick={() => removeProspect(r)}>삭제</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );

  const menuItems = [
    ['dashboard', '대시보드'],
    ['prospects', `조사대상 ${prospectOpen.length}`],
    ['targets', `업체관리 ${targets.length}`],
    ['records', `진행 기록 ${rowsOf('records').length}`],
    ['contracts', `계약 ${rowsOf('contracts').length}`],
    ...(isAdmin ? [['perm', '권한 설정']] : []),
  ];

  return (
    <div className="gw-page gw-crm-page">
      <style>{CRM_CSS}</style>
      <div className="gw-crm-head">
        <h1>영업관리</h1>
        <span>노션 연동{perm?.me && <> · {perm.me.label} ({ROLE_LABEL[myRole]})</>}</span>
      </div>
      <nav className="gw-crm-menu" aria-label="영업관리 메뉴">
        {menuItems.map(([key, label]) => (
          <button key={key} type="button" className={!detail && view === key ? 'is-on' : ''} onClick={() => goView(key)}>{label}</button>
        ))}
        <button type="button" className="is-side" onClick={() => { load(); loadProspects(); }}>새로고침</button>
        <button type="button" className="is-side" onClick={exportCsv}>CSV</button>
      </nav>

      <input ref={importFileRef} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={onImportFile} aria-label="업체 업로드 파일" />
      {notice && <div className="gw-notice" role="status">{notice}</div>}
      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}

      {detail ? renderDetail() : view === 'perm' ? permPanel : view === 'prospects' ? prospectsView : view === 'dashboard' ? (
        data ? dashboard : <div className="gw-crm-empty">불러오는 중…</div>
      ) : (
        <>
          {tab === 'targets' && (
            <div className="gw-crm-stages" aria-label="단계별 업체 수">
              {stages.map((s) => {
                const count = targets.filter((r) => r.props['단계'] === s).length;
                return (
                  <button
                    key={s} type="button"
                    className={`gw-crm-chip${stageFilter === s ? ' is-on' : ''}`}
                    onClick={() => setStageFilter(stageFilter === s ? '' : s)}
                  >
                    <i style={{ background: STAGE_COLORS[s] || '#475569' }} />{s} {count}
                  </button>
                );
              })}
            </div>
          )}

          {formPanel}
          {tab === 'targets' && importDest === 'targets' && importPanel}

          <div className="gw-crm-tools">
            {(tab === 'targets' || canEdit) && (
              <button type="button" className="gw-crm-new" onClick={() => openForm(tab)}>
                {tab === 'targets' ? '+ 새 업체' : tab === 'records' ? '+ 새 진행 기록' : '+ 새 계약'}
              </button>
            )}
            {tab === 'targets' && (
              <>
                <button type="button" className="gw-crm-back" style={{ margin: 0 }} onClick={() => { setImportDest('targets'); importFileRef.current?.click(); }}>CSV·엑셀 업로드</button>
                <button type="button" className="gw-crm-back" style={{ margin: 0 }} onClick={downloadTemplate}>양식 다운로드</button>
              </>
            )}
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="업체코드·업체명·담당자·연락처 검색" aria-label="검색" />
            {tab === 'targets' && (
              <>
                <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} aria-label="단계 필터">
                  <option value="">단계 전체</option>
                  {stages.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} aria-label="담당 직원 필터">
                  <option value="">담당 전체</option>
                  {owners.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
                <select value={dueFilter} onChange={(e) => setDueFilter(e.target.value)} aria-label="연락 일정 필터">
                  <option value="">일정 전체</option>
                  <option value="overdue">연락 지연</option>
                  <option value="today">오늘 연락</option>
                  <option value="week">이번 주 연락</option>
                </select>
              </>
            )}
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="정렬">
              <option value="due">다음 연락일 순</option>
              <option value="recent">최근 수정 순</option>
              <option value="name">이름 순</option>
              <option value="amount">금액 순</option>
            </select>
            <span className="gw-crm-small">{filtered.length}건</span>
          </div>

          {!data && <div className="gw-crm-empty">불러오는 중…</div>}
          {data && filtered.length === 0 && <div className="gw-crm-empty">조건에 맞는 내용이 없습니다.</div>}
          <div className="gw-crm-cards">
            {tab === 'targets' ? filtered.map(renderCompanyCard) : filtered.map((r) => renderItemCard(tab, r))}
          </div>
        </>
      )}
    </div>
  );
}
