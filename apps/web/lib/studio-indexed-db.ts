export function afterRequests(requests:IDBRequest[],run:()=>void,fail:(error:unknown)=>void) {
  let remaining=requests.length;
  for(const request of requests)request.onsuccess=()=>{
    if(--remaining)return;
    try{run();}catch(error){fail(error);}
  };
}

export function createStudioDatabase(
  indexedDB:IDBFactory|undefined,name:string,version:number,
  upgrade:(request:IDBOpenDBRequest)=>void,
  errors:{unavailable:()=>Error;blocked:()=>Error;normalize:(error:unknown)=>Error},
) {
  let connection:IDBDatabase|null=null,opening:Promise<IDBDatabase>|null=null;
  function open():Promise<IDBDatabase>{
    if(connection)return Promise.resolve(connection);
    if(opening)return opening;
    if(!indexedDB||typeof indexedDB.open!=='function')return Promise.reject(errors.unavailable());
    opening=new Promise<IDBDatabase>((resolve,reject)=>{
      let request:IDBOpenDBRequest,settled=false;
      const rejectOnce=(error:unknown)=>{if(!settled){settled=true;reject(errors.normalize(error));}};
      try{request=indexedDB.open(name,version);}catch(error){rejectOnce(error);return;}
      request.onupgradeneeded=()=>upgrade(request);
      request.onerror=()=>rejectOnce(request.error);
      request.onblocked=()=>rejectOnce(errors.blocked());
      request.onsuccess=()=>{const db=request.result;if(settled){db.close();return;}settled=true;connection=db;db.onversionchange=()=>{db.close();if(connection===db)connection=null;};resolve(db);};
    }).finally(()=>{opening=null;});
    return opening;
  }
  async function transaction<T>(stores:string|string[],mode:IDBTransactionMode,action:(tx:IDBTransaction,done:(value:T)=>void,abort:(error:unknown)=>void)=>void):Promise<T>{
    const db=await open();
    return new Promise<T>((resolve,reject)=>{
      let tx:IDBTransaction,result:T,failure:Error|null=null;
      try{tx=db.transaction(stores,mode);}catch(error){reject(errors.normalize(error));return;}
      tx.oncomplete=()=>resolve(result);
      tx.onerror=()=>{};
      tx.onabort=()=>reject(failure??errors.normalize(tx.error));
      const abort=(error:unknown)=>{failure=errors.normalize(error);try{tx.abort();}catch{reject(failure);}};
      try{action(tx,value=>{result=value;},abort);}catch(error){abort(error);}
    });
  }
  return {open,transaction,close:()=>{connection?.close();connection=null;}};
}
