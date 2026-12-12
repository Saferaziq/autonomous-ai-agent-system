// Integration module; call only with the authenticated UJANG Supabase client.
export async function loadDashboardData(client, ownerId, doc = document) {
  const session = await client.auth.getSession();
  if (!ownerId || session.error || session.data?.session?.user?.id !== ownerId) throw new Error('Sesi Owner tidak valid');
  const specs = [
    ['tasks-tbody','ujang_tasks','title,status,assigned_agent,risk_level',['title','assigned_agent','status',null,'risk_level',null,null]],
    ['projects-tbody','ujang_projects','title,status,progress',['title',null,'status','progress',null,null,null]],
    ['skills-tbody','ujang_skills','name,status,skill_code',['name','skill_code',null,'status',null,null]],
    ['agents-grid','ujang_agents','name,status',['name','status']]
  ];
  return Promise.all(specs.map(async ([id,table,columns,fields]) => {
    const el=doc.getElementById(id);
    if (!el) return {table,status:'MISSING_VIEW'};
    const grid=id==='agents-grid';
    const message=(value)=>{el.replaceChildren();if(grid){el.textContent=value;return;}const row=el.insertRow();const cell=row.insertCell();cell.colSpan=fields.length;cell.textContent=value;};
    message('Memuat data aktual...');
    try {
      const result=await client.from(table).select(columns).eq('owner_id',ownerId).limit(100);
      if(result.error || !Array.isArray(result.data)) throw new Error('QUERY_FAILED');
      if(!result.data.length){message('Belum ada data');return {table,status:'EMPTY',count:0};}
      el.replaceChildren();
      for(const item of result.data){
        if(grid){const card=doc.createElement('div');card.className='panel';card.textContent=fields.map(k=>String(item[k]??'—')).join(' — ');el.append(card);}
        else {const row=el.insertRow();for(const field of fields){const cell=row.insertCell();cell.textContent=field===null?'—':String(item[field]??'—');}}
      }
      return {table,status:'LOADED',count:result.data.length};
    }catch{message('Gagal memuat data aktual');return {table,status:'FAILED'};}
  }));
}
