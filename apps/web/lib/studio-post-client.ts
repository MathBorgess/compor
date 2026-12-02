import {postMutationSchema} from './post-catalog';

type PostAddress = {projectId:string;pieceId:string};

export async function createStudioPost(input: PostAddress & {name:string}, fetchApi:typeof fetch = fetch) {
  const response=await fetchApi('/api/posts',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),
  });
  if(!response.ok)throw Error('unconfirmed');
  const result=postMutationSchema.parse(await response.json());
  if(result.status!=='created'||result.post.projectId!==input.projectId||
    result.post.pieceId!==input.pieceId||result.post.name!==input.name||result.post.deleted)throw Error('unconfirmed');
  return result.post;
}

export async function deleteStudioPost(input: PostAddress, fetchApi:typeof fetch = fetch) {
  const response=await fetchApi('/api/posts',{
    method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify(input),
  });
  const result=postMutationSchema.parse(await response.json());
  if(response.status===409&&result.status==='pending')return result;
  if(!response.ok||result.status!=='deleted'||result.post.projectId!==input.projectId||
    result.post.pieceId!==input.pieceId||!result.post.deleted)throw Error('unconfirmed');
  return result;
}
