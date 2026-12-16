'use strict';

const historyCsv=(()=>{
  function read(text) {
    const head=text.split(/[\r\n]/,1)[0];
    const delimiter=[',',';','\t'].sort((a,b)=>head.split(b).length-head.split(a).length)[0];
    const rows=[];
    let row=[],cell='',quoted=false;
    for (let i=0;i<text.length;i++) {
      const ch=text[i];
      if (quoted) {
        if (ch==='"'&&text[i+1]==='"') {cell+='"';i++;}
        else if (ch==='"') quoted=false;
        else cell+=ch;
      } else if (ch==='"'&&!cell) quoted=true;
      else if (ch===delimiter) {row.push(cell);cell='';}
      else if (ch==='\r'||ch==='\n') {
        if (ch==='\r'&&text[i+1]==='\n') i++;
        row.push(cell);
        rows.push(row);
        cell='';row=[];
      } else cell+=ch;
    }
    if (quoted) throw new Error('CSV 中有未闭合的引号。');
    if (row.length||cell) rows.push([...row,cell]);
    return rows;
  }
  function write(rows) {
    const cell=value=>{
      const safe=typeof value==='string'&&/^[\s\u0000-\u001f]*[=+@-]/.test(value)?"'"+value:String(value??'');
      return '"'+safe.replaceAll('"','""')+'"';
    };
    return '\ufeff'+rows.map(row=>row.map(cell).join(',')).join('\r\n');
  }
  return {read,write};
})();
if (typeof module==='object') module.exports=historyCsv;
