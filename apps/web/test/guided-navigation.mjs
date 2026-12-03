import {mockPostCatalog} from './mock-post-catalog.mjs';
const namedPosts=new WeakMap();
export const postCards=page=>page.getByRole('button',{name:/(Abrir post e conversa|Continuar preparação|Continuar rascunho)$/});
/** Navigate the production UI through the same explicit actions as a person. */
export async function finishPreparation(page,{useDefault=false,preparePost=true}={}) {
 await mockPostCatalog(page);
 await page.getByRole('navigation',{name:'Preparação do projeto',exact:true}).or(page.getByRole('button',{name:'Configurações do projeto',exact:true})).first().waitFor();
 if (!await page.getByRole('navigation',{name:'Preparação do projeto',exact:true}).isVisible()) {if(preparePost)await beginPost(page);return;}
 for(let step=0;step<3;step++){
  const last=page.getByRole('button',{name:'Continuar para a IA',exact:true});
  if(await last.isVisible()){await last.click();break;}
  const next=page.getByRole('button',{name:'Continuar',exact:true});
  if(!await next.isVisible())break;
  await next.click();
 }
 const finish=page.getByRole('button',{name:/^(Preparar primeiro post|Continuar sem referências)$/});
 if(await page.getByRole('heading',{name:'Escolha sua IA',exact:true}).isVisible()){
  if(useDefault){await page.getByRole('button',{name:/^Usar a IA do Compor/}).click();await page.getByRole('button',{name:/^Continuar para (referências|o post)$/}).click();}
  else await page.getByRole('button',{name:'Escolher depois',exact:true}).click();
  await finish.or(page.getByRole('heading',{name:'Crie seu primeiro post',exact:true})).first().waitFor();
 }
 if(await finish.isVisible()){await finish.click();await page.locator('.reference-step').waitFor({state:'hidden'});}
 if(preparePost)await beginPost(page);
}
async function beginPost(page){
 const create=page.getByRole('button',{name:'Criar novo post',exact:true});
 if(await create.isVisible()){
  const existing=postCards(page).first();
  if(await existing.isVisible())await existing.click();else await create.click();
 }
 const next=page.getByRole('button',{name:'Continuar para criação',exact:true});
 if(await next.isVisible()){const name=page.getByRole('textbox',{name:'Nome do post',exact:true});if(await name.isVisible()&&!await name.inputValue()){const number=(namedPosts.get(page)??0)+1;namedPosts.set(page,number);await name.fill(`Post ${number}`);}await next.click();await name.waitFor({state:'hidden'});}
}
export async function openPostEditor(page){
 await finishPreparation(page);
 const first=postCards(page).first();
 if(await first.isVisible())await first.click();
 else if(await page.getByRole('button',{name:'Criar novo post',exact:true}).isVisible())await page.getByRole('button',{name:'Criar novo post',exact:true}).click();
 const manual=page.getByRole('button',{name:/^(Começar sem IA, no editor|Abrir no editor)$/});
 if(await manual.isVisible())await manual.click();
 const minimize=page.getByRole('button',{name:'Minimizar conversa',exact:true});
 if(page.viewportSize().width<=800&&await minimize.isVisible())await minimize.click();
 const fields=page.getByRole('button',{name:'Textos',exact:true});
 if(await fields.isVisible()&&await fields.getAttribute('aria-expanded')!=='true')await fields.click();
 await page.getByLabel('Título',{exact:true}).waitFor();
 const variants=page.getByRole('button',{name:'Versões',exact:true});if(await variants.isVisible()&&await variants.getAttribute('aria-expanded')!=='true')await variants.click();
}
export async function openSettings(page,tab='Contexto'){
 const references=page.locator('.reference-step');
 if(await references.isVisible()){if(tab==='Referências')return references;await closeSettings(page);}
 await finishPreparation(page,{preparePost:false});
 const panel=page.getByRole('dialog',{name:'Configurações do projeto',exact:true});
 if(!await panel.isVisible())await page.getByRole('button',{name:'Configurações do projeto',exact:true}).click();
 await panel.getByRole('navigation',{name:'Configurações',exact:true}).getByRole('button',{name:tab,exact:true}).click();
 const target=tab==='Referências'?page.locator('.reference-step'):panel;
 // The next action may switch tabs; do not inspect visibility before React mounts this destination.
 await target.waitFor();
 return target;
}
export async function closeSettings(page){
 const composerReferences=page.locator('[data-first-post-composer]').getByRole('dialog',{name:'Referências deste post',exact:true});
 if(await composerReferences.isVisible()){
  await composerReferences.getByRole('button',{name:'Voltar ao post',exact:true}).click();await composerReferences.waitFor({state:'hidden'});return;
 }
 const references=page.locator('.reference-step');
 if(await references.isVisible()){const images=references.getByRole('button',{name:'Voltar às imagens',exact:true});if(await images.isVisible())await images.click();await references.getByRole('button',{name:/^(Voltar ao post|Voltar aos posts|Voltar ao pedido|Preparar primeiro post|Continuar sem referências)$/}).click();await references.waitFor({state:'hidden'});return;}
 const panel=page.getByRole('dialog',{name:'Configurações do projeto',exact:true});
 if(await panel.isVisible()){await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});}
}
export async function openConversation(page){
 const references=page.locator('.reference-step:visible,[data-first-post-composer] dialog[open]').first();
 if(await references.isVisible()){const comment=references.getByRole('button',{name:'Comentar seleção',exact:true});if(await comment.isVisible())await comment.click();const message=references.locator('.reference-workbench-conversation').getByRole('textbox',{name:'Sua mensagem',exact:true});await message.waitFor();return message;}
 await beginPost(page);
 const composer=page.locator('[data-first-post-composer]');
 const details=composer.locator('summary').filter({hasText:'Ver conversa'});
 if(await details.isVisible()){
  if(!await details.evaluate(summary=>summary.parentElement.open))await details.click();
  const message=composer.getByRole('textbox',{name:'Sua mensagem',exact:true});
  await message.waitFor();return message;
 }
 const fromComposer=composer.getByRole('button',{name:/^Abrir (no editor|conversa)$/});
 if(await fromComposer.isVisible())await fromComposer.click();
 const launcher=page.getByRole('button',{name:'Abrir conversa',exact:true});
 const message=page.locator('.guided-conversation:not([hidden])').getByRole('textbox',{name:'Sua mensagem',exact:true});
 if(await launcher.isVisible())await launcher.click();
 await message.waitFor();return message;
}

export async function addProjectReferences(page,files){
 const panel=await openSettings(page,'Referências');
 await panel.getByRole('combobox',{name:'Fonte',exact:true}).selectOption('upload');
 await panel.locator('input[type="file"]').setInputFiles(files);
}
