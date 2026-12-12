import { lazy, Suspense, useRef, useState } from "react";
import { Icon, Metric } from "./UI.jsx";
import { JOBS_LIMIT, jobAction } from "./service.js";
import Queue from "./Queue.jsx";
import { DEFAULT_QUEUE_FILTERS } from "./queueFilters.js";
import { searchProduction, presetLibrary } from "./search.js";
import { ViewStateContext } from "./viewState.js";
import ProductionFrame from "./ProductionFrame.jsx";
import { VIEWS } from "./views.js";
import { count, millis } from "./model.js";
import "./Workspace.css";

const Wizard=lazy(()=>import("./Wizard.jsx"));
const PdfPreview=lazy(()=>import("./Wizard.jsx").then(module=>({default:module.PdfPreview})));
const History=lazy(()=>import("./History.jsx"));
const Analytics=lazy(()=>import("./Analytics.jsx"));
const Archive=lazy(()=>import("./ProductionReportArchive"));
const Library=lazy(()=>import("./Library.jsx"));
const Settings=lazy(()=>import("./Operations.jsx").then(module=>({default:module.Settings})));
const Inventory=lazy(()=>import("./Operations.jsx").then(module=>({default:module.Inventory})));

function ViewError({message,onRetry}) {
  return <section role="alert" className="pp-error">
    <p>No se pudo cargar esta vista. {message}</p>
    <button type="button" className="pp-btn" onClick={onRetry}>Reintentar</button>
  </section>;
}

export default function PrintProduction(props) {
  const {jobs=[],printers=[],products=[],settings={},initialSource,onNavigate,isAdmin,reportAllowed,shell,onViewChange,libraryReady=true,agentsReady=true}=props;
  const view=props.view==="reports"&&reportAllowed===false?"queue":(props.view||"queue");
  const [wizard,setWizard]=useState(initialSource?.source ? initialSource : null);
  const [selection,setSelection]=useState(""),[older,setOlder]=useState(null);
  const [preview,setPreview]=useState(null),[message,setMessage]=useState(""),[error,setError]=useState("");
  const [queueFilters,setQueueFilters]=useState(DEFAULT_QUEUE_FILTERS);
  // Estado ligero (filtros y selecciones) de las subpestañas; no contiene datos ni escuchas.
  const [viewState]=useState(()=>new Map());
  const ops=useRef(new Map());
  const monthStart=new Date(new Date().getFullYear(),new Date().getMonth(),1).getTime();
  const recent=jobs.filter(j=>millis(j.createdAt)>=monthStart);
  const sumAccepted=list=>list.reduce((n,j)=>n+(Number(j.accepted)||0),0);
  const accepted=sumAccepted(recent);
  // La suscripción trae los últimos trabajos actualizados: el mes está completo solo si el corte queda antes de su inicio.
  const monthComplete=jobs.length<JOBS_LIMIT||millis(jobs.at(-1)?.updatedAt)<monthStart;
  const partial=monthComplete?undefined:`Últimos ${JOBS_LIMIT} trabajos actualizados`;
  function changeView(next) {
    setMessage("");setError("");
    onViewChange?.(next);
  }
  // Busca solo en datos ya cargados; el encabezado recalcula los resultados al escribir.
  const onSearch=query=>searchProduction(query,{jobs,printers,products,productionTemplates:props.productionTemplates||[],reportAllowed},{
    view:next=>{setWizard(null);changeView(next);},
    job:job=>{setWizard(null);setQueueFilters(DEFAULT_QUEUE_FILTERS);openJob(job);},
    library:(target,text,selection)=>{setWizard(null);presetLibrary(viewState,target,text,selection);changeView(target);},
  });
  function openJob(job) {
    if(!job?.id)return;
    setOlder(job);setSelection(job.id);changeView("queue");
  }
  function start(initial={}) {setMessage("");setError("");setWizard(initial);}
  async function act(job,action,payload={}) {
    const signature=JSON.stringify([job.id,action,payload]);
    let op=ops.current.get(signature);
    if(!op){op={id:crypto.randomUUID()};ops.current.set(signature,op);}
    if(op.promise)return op.promise;
    const run=jobAction({...payload,action,jobId:job.id,requestId:op.id}).then(result=>{
      ops.current.delete(signature);setError("");
      if(action==="reprint") {
        const newId=result?.jobId||result?.id;
        if(newId){setOlder(null);setSelection(newId);changeView("queue");}
        setMessage("Se creó un borrador de reimpresión vinculado al trabajo original.");
      }else setMessage("Operación registrada.");
      return result;
    }).catch(ex=>{op.promise=null;throw ex;});
    op.promise=run;return run;
  }
  function saved(result) {
    setWizard(null);changeView("queue");setOlder(null);setSelection(result?.jobId||result?.id||"");setMessage("Trabajo guardado.");
  }
  const visibleJobs=older&&!jobs.some(j=>j.id===older.id)?[older,...jobs]:jobs;
  const actions=wizard?[]:[
    {icon:"cloud",label:"Importar desde Nube AS",onClick:()=>start({openCloud:true})},
    {icon:"plus",label:"Nueva impresión",primary:true,onClick:()=>start()},
  ];
  return <ProductionFrame shell={shell} actions={actions} onSearch={onSearch}>
    <ViewStateContext value={viewState}>
    <section className="pp-shell" aria-label="Gestor de producción de Imprenta">
    <Suspense fallback={<p className="pp-loading" role="status">Cargando la vista…</p>}>
      {wizard?<Wizard initial={wizard} openCloud={wizard.openCloud} settings={settings} printers={printers} products={products} onNavigate={onNavigate} onClose={()=>setWizard(null)} onSaved={saved}/>:
      <><nav className="pp-view-tabs" aria-label="Secciones de producción">{Object.entries(VIEWS).filter(([key])=>key!=="reports"||reportAllowed!==false).map(([id,[label,icon]])=><button key={id} aria-current={id===view?"page":undefined} onClick={()=>changeView(id)}><Icon name={icon} size={17}/>{label}</button>)}</nav>
      {message&&<p className="pp-notice" role="status">{message}<button type="button" aria-label="Cerrar aviso" onClick={()=>setMessage("")}>×</button></p>}
      {error&&<p className="pp-error" role="alert">{error}</p>}
      {view==="queue"&&<><div className="pp-metrics"><Metric label="Trabajos recientes del mes" value={count(recent.length)} icon="layers" detail={partial}/><Metric label="Unidades aprobadas" value={count(accepted)} icon="check" tone="emerald" detail={partial}/><Metric label="Libros terminados" value={count(sumAccepted(recent.filter(j=>j.type==="book")))} icon="book" detail={partial}/><Metric label="Credenciales aceptadas" value={count(sumAccepted(recent.filter(j=>j.type==="credential")))} icon="credential" tone="violet" detail={partial}/><Metric label="Certificados aceptados" value={count(sumAccepted(recent.filter(j=>j.type==="certificate")))} icon="certificate" tone="amber" detail={partial}/></div>
        <Queue filters={queueFilters} onFilters={setQueueFilters} jobs={visibleJobs} printers={printers} isAdmin={isAdmin} selectedId={selection} onSelect={val=>setSelection(typeof val==="string"?val:val?.id)} onAction={act} onDocument={setPreview} settings={settings} user={props.user} supplyItems={props.supplyItems} onNavigate={(target,job)=>target==="new"?start():onNavigate(target,job?.source?.requestId||job?.requestId)} onEdit={job=>start({job})}/></>}
      {view==="history"&&<History printers={printers} onOpen={openJob} onReprint={(job,reason)=>act(job,"reprint",{reason})}/>}
      {(view==="stats"||view==="reports")&&<Analytics view={view} printers={printers} generatedCertificates={props.generatedCertificates||[]} canViewCosts={isAdmin}/>}
      {view==="reports"&&<Archive {...props}/>}
      {view==="inventory"&&<Inventory {...props} onAction={act}/>}
      {(view==="catalog"||view==="templates")&&(props.libraryError?<ViewError message={props.libraryError} onRetry={props.onRetryLibrary}/>:libraryReady?<Library {...props} key={view} view={view} onStart={start} onPreview={setPreview}/>:<p className="pp-loading" role="status">Cargando materiales y plantillas…</p>)}
      {view==="settings"&&(props.agentsError?<ViewError message={props.agentsError} onRetry={props.onRetryAgents}/>:agentsReady?<Settings {...props}/>:<p className="pp-loading" role="status">Cargando agentes de impresión…</p>)}</>}
      {preview&&<PdfPreview source={preview} onClose={()=>setPreview(null)}/>}
    </Suspense>
    </section>
    </ViewStateContext>
  </ProductionFrame>;
}
