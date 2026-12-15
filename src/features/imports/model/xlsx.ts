import { posix } from 'node:path';
import { SaxesParser } from 'saxes';
import { fromBuffer } from 'yauzl';

export type WorkbookCell = string | { display: string; problem: string };
export type WorkbookRow = { row_number: number; values: WorkbookCell[] };
export const rowLimit = 25_000;
export const columnLimit = 150;
export const cellLimit = 8_000;
const expandedLimit = 100 * 1024 * 1024;
const mappedCellProblem = 'Replace formulas, errors, and links in mapped cells with plain values';

export class WorkbookError extends Error {}

async function inspectArchive(bytes: Buffer) {
  return new Promise<Map<string, Buffer>>((resolve, reject) => {
    fromBuffer(bytes, { lazyEntries:true, validateEntrySizes:true }, (error, zip) => {
      if (error || !zip) return reject(new WorkbookError('The workbook is not a valid XLSX file.'));
      let expanded = 0;
      let entries = 0;
      const xml = new Map<string,Buffer>();
      const seen = new Set<string>();
      zip.on('error', () => reject(new WorkbookError('The XLSX archive could not be read.')));
      zip.on('entry', (entry) => {
        expanded += entry.uncompressedSize;
        entries++;
        const path = entry.fileName;
        if (expanded > expandedLimit || entries > 500 || entry.isEncrypted() || seen.has(path) ||
          /(?:vbaproject|externallinks|embeddings|activex)/i.test(path)) {
          zip.close();
          reject(new WorkbookError('The workbook exceeds expansion limits or contains unsupported active or external content.'));
          return;
        }
        seen.add(path);
        if (path.endsWith('/')) { zip.readEntry(); return; }
        const retain = path.startsWith('xl/') && /\.(?:xml|rels)$/.test(path);
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) { zip.close(); reject(new WorkbookError('The XLSX archive is invalid.')); return; }
          const chunks: Buffer[] = [];
          stream.on('error', () => { zip.close(); reject(new WorkbookError('The workbook expanded beyond its declared size.')); });
          stream.on('data', (chunk: Buffer) => { if (retain) chunks.push(chunk); });
          stream.on('end', () => {
            if (retain) xml.set(path,Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => xml.has('xl/workbook.xml') ? resolve(xml) : reject(new WorkbookError('The archive does not contain an XLSX workbook.')));
      zip.readEntry();
    });
  });
}

function parseXml(bytes: Buffer, handlers: {
  open?: (name:string, attributes:Record<string,string>)=>void;
  close?: (name:string)=>void;
  text?: (text:string)=>void;
}) {
  const parser = new SaxesParser({xmlns:false});
  const local = (name:string) => name.split(':').at(-1)!;
  parser.on('doctype', () => { throw new WorkbookError('The workbook contains unsupported XML declarations.'); });
  parser.on('opentag', (tag) => handlers.open?.(local(tag.name),tag.attributes));
  parser.on('closetag', (tag) => handlers.close?.(local(tag.name)));
  parser.on('text', (value) => handlers.text?.(value));
  parser.on('cdata', (value) => handlers.text?.(value));
  try {
    parser.write(new TextDecoder('utf-8',{fatal:true}).decode(bytes)).close();
  } catch (error) {
    if (error instanceof WorkbookError) throw error;
    throw new WorkbookError('The XLSX XML could not be read.');
  }
}

function stringsPart(xml?: Buffer) {
  const strings: string[] = [];
  if (!xml) return strings;
  let current = '';
  let collecting = false;
  let phonetic = false;
  parseXml(xml,{
    open(name) {
      if (name==='si') current='';
      if (name==='rPh') phonetic=true;
      if (name==='t') collecting=!phonetic;
    },
    close(name) {
      if (name==='rPh') phonetic=false;
      if (name==='t') collecting=false;
      if (name==='si') {
        if (current.length>cellLimit || strings.length>=rowLimit*columnLimit) throw new WorkbookError('The workbook exceeds its shared text limit.');
        strings.push(current);
      }
    },
    text(value) { if (collecting) current+=value; },
  });
  return strings;
}

function stylesPart(xml?:Buffer) {
  const formats=new Map<number,string>();
  const styles:number[]=[];
  if (!xml) return {formats,styles};
  let inCellStyles=false;
  parseXml(xml,{
    open(name, attributes) {
      if (name==='numFmt') formats.set(Number(attributes.numFmtId),attributes.formatCode);
      if (name==='cellXfs') inCellStyles=true;
      if (name==='xf' && inCellStyles) styles.push(Number(attributes.numFmtId ?? 0));
    },
    close(name) { if (name==='cellXfs') inCellStyles=false; },
  });
  return {formats,styles};
}

function formatNumber(value:string,id:number,format:string,date1904:boolean):WorkbookCell {
  const num=Number(value);
  if (!Number.isFinite(num) || value==='') return value;
  if (/^0{2,}$/.test(format) && Number.isSafeInteger(num) && num>=0) {
    if (format.length>cellLimit) throw new WorkbookError('A worksheet cell exceeds the text limit.');
    return String(num).padStart(format.length,'0');
  }
  const dateFormat=format.replace(/"[^"]*"|\\.|\[[^\]]*\]/g,'');
  const builtInDate=(id>=14 && id<=17) || id===22 || (id>=27 && id<=36) || (id>=50 && id<=58);
  if (!builtInDate && !/[yd]/i.test(dateFormat)) return value;
  const day=Math.floor(num);
  if (day<0 || day>2958465 || (!date1904 && day===60)) {
    return {display:value,problem:'Enter a valid date as a plain ISO date'};
  }
  const start=date1904 ? Date.UTC(1904,0,1) : Date.UTC(1899,11,day<60 ? 31 : 30);
  const result=new Date(start+day*86_400_000).toISOString();
  return result.startsWith('+') ? {display:value,problem:'Enter a valid date as a plain ISO date'} : result.slice(0,10);
}

function coordinate(ref:string) {
  const match = /^([A-Z]+)(\d+)$/i.exec(ref.replaceAll('$',''));
  if (!match || match[1].length>3) throw new WorkbookError('A worksheet cell reference is invalid.');
  let column=0;
  for (const letter of match[1].toUpperCase()) column=column*26+letter.charCodeAt(0)-64;
  return {column:column-1,row:Number(match[2])};
}

export async function readXlsx(bytes: Buffer,requestedSheet?:string | null):Promise<WorkbookRow[]> {
  const parts = await inspectArchive(bytes);
  const worksheets:{ name:string; id:string }[]=[];
  const relations=new Map<string,string>();
  let date1904=false;
  parseXml(parts.get('xl/workbook.xml')!,{
    open(name,attr) {
      if (name==='workbookPr') date1904=attr.date1904==='1' || attr.date1904==='true';
      if (name==='sheet') {
        const relationship=Object.keys(attr).find((key)=>key.endsWith(':id'));
        if (relationship) worksheets.push({name:attr.name,id:attr[relationship]});
      }
    },
  });
  const relationshipPart=parts.get('xl/_rels/workbook.xml.rels');
  if (!relationshipPart) throw new WorkbookError('The workbook has no worksheet relationships.');
  parseXml(relationshipPart,{ open(name,attr) {
    if (name==='Relationship' && attr.TargetMode!=='External' && attr.Type?.endsWith('/worksheet')) {
      relations.set(attr.Id,attr.Target.startsWith('/') ? posix.normalize(attr.Target.slice(1)) : posix.join('xl',attr.Target));
    }
  }});
  const selected=requestedSheet ? worksheets.find((sheet)=>sheet.name===requestedSheet) : worksheets[0];
  const sheetPath=selected && relations.get(selected.id);
  const sheetXml=sheetPath?.startsWith('xl/') ? parts.get(sheetPath) : undefined;
  if (!sheetXml) throw new WorkbookError('The selected worksheet does not exist.');
  const shared=stringsPart(parts.get('xl/sharedStrings.xml'));
  const {formats,styles}=stylesPart(parts.get('xl/styles.xml'));
  const rows:WorkbookRow[]=[];
  const hyperlinks:{column:number;row:number}[]=[];
  let row:WorkbookRow | undefined;
  let cell:{column:number;type:string;style:number;value:string;formula:string;hasFormula:boolean} | undefined;
  let activeText:'value'|'formula'|undefined;
  parseXml(sheetXml,{
    open(name,attr) {
      if (name==='row') {
        const number=attr.r===undefined ? (rows.at(-1)?.row_number ?? 0)+1 : Number(attr.r);
        if (!Number.isInteger(number) || number<=0 || number>rowLimit+1 || number<=(rows.at(-1)?.row_number ?? 0)) {
          throw new WorkbookError('The worksheet row numbers are invalid or exceed the row limit.');
        }
        row={row_number:number,values:[]};
      } else if (name==='c' && row) {
        const position=attr.r ? coordinate(attr.r) : {column:row.values.length,row:row.row_number};
        if (position.row!==row.row_number || position.column<0 || position.column>=columnLimit || position.column<row.values.length) {
          throw new WorkbookError('Worksheet cells are out of order or exceed the column limit.');
        }
        cell={column:position.column,type:attr.t ?? 'n',style:Number(attr.s ?? 0),value:'',formula:'',hasFormula:false};
      } else if (cell && name==='f') {
        cell.hasFormula=true;
        activeText='formula';
      } else if (cell && (name==='v' || name==='t')) {
        activeText='value';
      } else if (name==='hyperlink' && attr.ref) {
        if (attr.ref.includes(':')) throw new WorkbookError('Remove hyperlinks that span cell ranges before uploading.');
        hyperlinks.push(coordinate(attr.ref));
      }
    },
    close(name) {
      if (name==='v' || name==='t' || name==='f') activeText=undefined;
      if (name==='row' && row) { rows.push(row); row=undefined; }
      if (name!=='c' || !row || !cell) return;
      let content:WorkbookCell=cell.value;
      if (cell.hasFormula || cell.type==='e') {
        content={display:cell.formula ? '='+cell.formula : cell.value,problem:mappedCellProblem};
      } else if (cell.type==='s') {
        const value=shared[Number(cell.value)];
        if (value===undefined) throw new WorkbookError('A worksheet shared text reference is invalid.');
        content=value;
      } else if (cell.type==='n') {
        const index=styles[cell.style] ?? 0;
        content=formatNumber(cell.value,index,formats.get(index) ?? '',date1904);
      } else if (cell.type==='d') {
        content=cell.value.slice(0,10);
      } else if (cell.type==='b') {
        content=cell.value==='1' ? 'TRUE' : 'FALSE';
      }
      while (row.values.length<cell.column) row.values.push('');
      row.values.push(content);
      cell=undefined;
    },
    text(value) {
      if (cell && activeText) {
        cell[activeText]+=value;
        if (cell[activeText].length>cellLimit) throw new WorkbookError('A worksheet cell exceeds the text limit.');
      }
    },
  });
  if (hyperlinks.length) {
    const byRow=new Map(rows.map((value)=>[value.row_number,value]));
    for (const {column,row:number} of hyperlinks) {
      const row=byRow.get(number);
      const value=row?.values[column];
      if (row && typeof value==='string' && value) row.values[column]={display:value,problem:mappedCellProblem};
    }
  }
  return rows;
}
