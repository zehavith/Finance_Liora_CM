/* La passerelle de l'application : elle répond à la page à la place des connecteurs de Claude.
   La page ne voit aucun jeton. Elle demande « lis telle ligne de Monday » ou « écris ce brouillon »,
   l'application le fait avec ses propres autorisations et rend le résultat. La recherche des
   mails, elle, ne passe pas par ici : c'est celle de l'application, sur ses propres écrans. */
(function(){
  "use strict";
  const ETAT = __ETAT__, JETON = ETAT.jeton;

  /* Ce que la page retient d'une ouverture à l'autre vit dans l'application : le navigateur
     ne peut pas le garder, l'outil changeant de port à chaque lancement. */
  const poser = Storage.prototype.setItem, oter = Storage.prototype.removeItem, attente = {};
  try{ Object.keys(ETAT.memoire || {}).forEach(k=>poser.call(localStorage, k, ETAT.memoire[k])); }catch(_){}

  async function appel(chemin, corps){
    let reponse;
    try{
      reponse = await fetch(chemin, { method: corps === undefined ? "GET" : "POST",
        headers: {"X-Jeton": JETON, "Content-Type": "application/json"},
        body: corps === undefined ? undefined : JSON.stringify(corps) });
    }catch(_){ throw {code:"server_unavailable", message:"L'application ne répond plus : rouvrez-la, puis rechargez cette page."}; }
    let charge = {};
    try{ charge = await reponse.json(); }catch(_){}
    if(!reponse.ok) throw {code:(charge && charge.code) || "tool_error", message:(charge && charge.erreur) || ("Erreur " + reponse.status)};
    return charge;
  }
  const retenir = (cle, valeur) => { if(!/^contentieux-liora-/.test(cle)) return;
    clearTimeout(attente[cle]); attente[cle] = setTimeout(()=>{ appel("/api/memoire", {cle, valeur}).catch(()=>{}); }, 1200); };
  Storage.prototype.setItem = function(cle, valeur){ poser.call(this, cle, valeur); if(this === localStorage) retenir(String(cle), String(valeur)); };
  Storage.prototype.removeItem = function(cle){ oter.call(this, cle); if(this === localStorage) retenir(String(cle), null); };

  const mcp = {
    callTool: async (serveur, outil, entree) => ({ payload:(await appel("/api/connecteur", {serveur, outil, entree:entree || {}})).payload })
  };
  const downloads = {
    save: async ({filename, data}) => {
      const blob = data instanceof Blob ? data : new Blob([data], {type:"application/octet-stream"});
      const lien = document.createElement("a"); lien.href = URL.createObjectURL(blob); lien.download = filename;
      document.body.appendChild(lien); lien.click(); lien.remove(); setTimeout(()=>URL.revokeObjectURL(lien.href), 5000);
    }
  };
  /* Le suivi : le fichier de l'application, vu par la page comme sa base. */
  const cleDoc = ref => String(ref).replace(/[^A-Za-z0-9_.~:@+-]/g,"_").slice(0,150) || "_";
  const instantane = docs => ({ docs:docs.map(x=>({id:cleDoc(x.ref), exists:true, data:()=>x})), metadata:{fromCache:false, hasPendingWrites:false} });
  const suivi = async () => (await appel("/api/suivi-page")).docs || [];
  const db = {
    collection: () => { const requete = {
      limit: () => requete,
      get: async () => instantane(await suivi()),
      onSnapshot: (suite, erreur) => { suivi().then(d=>suite(instantane(d))).catch(e=>{ if(erreur) erreur(e); }); return ()=>{}; } };
      return requete; },
    doc: chemin => { const [groupe, id] = String(chemin).split("/"); return {
      get: async () => {
        if(groupe === "reglages"){ const j = await appel("/api/annuaire-page"); return {id, exists:true, data:()=>({fiches:j.fiches || {}}), metadata:{fromCache:false}}; }
        const x = (await suivi()).find(y=>cleDoc(y.ref) === id); return {id, exists:!!x, data:()=>x, metadata:{fromCache:false}}; },
      set: async corps => { if(groupe === "suivi") await appel("/api/suivi-page", {entree:corps}); },
      delete: async () => {} }; }
  };
  const capacites = {mcp, downloads, db};
  window.claude = { use: async nom => capacites[nom] || null };
  window.__LOCAL__ = { version:ETAT.version, boites:ETAT.boites || [], reglages:ETAT.reglages || {}, releveDu:ETAT.releve_du || "",
    /* Vrai quand un jeton Pennylane est enregistré sur le poste. La page n'en sait pas plus : le jeton reste dans l'application. */
    pennylane:!!ETAT.pennylane, appel };

  /* L'application se ferme quand plus aucune page ne lui parle : on bat la mesure. Un onglet
     passé à l'arrière-plan voit ses minuteries ralenties, puis gelées : on bat donc aussi dès
     qu'il revient au premier plan, au moment où l'on va s'en servir. */
  const battre = () => { fetch("/api/vivant", {headers:{"X-Jeton": JETON}}).catch(()=>{}); };
  setInterval(battre, 20000);
  ["visibilitychange", "focus"].forEach(quoi => window.addEventListener(quoi, () => { if(document.visibilityState !== "hidden") battre(); }));
})();
