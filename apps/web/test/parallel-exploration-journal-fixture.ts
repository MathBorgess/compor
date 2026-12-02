import {uuid} from '../lib/schema.ts';
import {
  createParallelJournalConnection,createParallelJournalStore,parallelJournalKey,parallelJournalScopeSchema,
  ParallelJournalError,parseParallelJournal,parseParallelPreparation,
  type ParallelJournal,type ParallelPreparation,type ParallelScope,
} from '../lib/parallel-exploration-journal.ts';

export {createParallelJournalStore};

const intentSchema=uuid();

/** Seed legacy state and inspect committed history with the application's journal transaction implementation. */
export function createParallelJournalFixtureStore(options?:Parameters<typeof createParallelJournalConnection>[0]) {
  const connection=createParallelJournalConnection(options);
  const store=createParallelJournalStore(options);

  async function createBeforeDispatch(input:unknown):Promise<ParallelJournal> {
    let value:ParallelJournal;
    try{value=parseParallelJournal(input);}catch{throw new ParallelJournalError('parallel_storage_invalid');}
    if(value.visualInput!==undefined||value.revision!==0||value.progress.wait.mode!=='none'||value.progress.children.some(item=>item.status!=='unconfirmed'||item.revision!==0))throw new ParallelJournalError('parallel_storage_invalid');
    const address=parallelJournalKey(value);
    return connection.transaction('readwrite',(journal,done,abort)=>{
      const request=journal.get(address);
      request.onsuccess=()=>{
        if(request.result!==undefined){abort(new ParallelJournalError('parallel_storage_exists'));return;}
        try{journal.add(value,address);done(value);}catch(error){abort(error);}
      };
    });
  }

  async function loadArchivedPreparation(scope:ParallelScope,intentId:string):Promise<ParallelPreparation|null> {
    const address=parallelJournalScopeSchema.parse(scope),intent=intentSchema.parse(intentId);
    return connection.transaction('readonly',(history,done,abort)=>{
      const request=history.get(JSON.stringify([address.userId,address.batchId,intent]));
      request.onsuccess=()=>{
        try{
          if(request.result===undefined){done(null);return;}
          const value=parseParallelPreparation(request.result);
          if(value.userId!==address.userId||value.projectId!==address.projectId||value.batchId!==address.batchId||value.intentId!==intent)throw Error();
          done(value);
        }catch{abort(new ParallelJournalError('parallel_storage_corrupt'));}
      };
    },'preparationHistory');
  }

  return {...store,createBeforeDispatch,loadArchivedPreparation,close(){store.close();connection.close();}};
}
