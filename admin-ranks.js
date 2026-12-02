/* Administración de rangos. Usa los mismos pedidos y descuentos que la tienda. */
const AdminRanks = {
  selected: "bronze",
  query: "",
  members: null,
  owner: null,
  loading: false,
  error: "",
  updatedAt: null,
  requestId: 0,
  reset(){
    this.requestId++;
    this.members = null;
    this.owner = null;
    this.loading = false;
    this.error = "";
    this.updatedAt = null;
    this.query = "";
    const box = $("privateRanks");
    if(box) box.innerHTML = "";
  },
  allowed(){ return !!(state.user && state.isPrivate); },
  async load(){
    if(!this.allowed()){ this.reset(); return; }
    const uid = state.user.uid;
    const request = ++this.requestId;
    this.owner = uid;
    this.members = null;
    this.loading = true;
    this.error = "";
    this.render();
    try{
      // No mostrar rangos calculados sobre lecturas parciales o copias locales.
      const [users, orders, inbox, deleted] = await Promise.all([
        db.collection("users").get(),
        db.collection("orders").get(),
        db.collection("orderInbox").get(),
        db.collection("settings").doc("deletedOrders").get()
      ]);
      if(request !== this.requestId || !this.allowed() || state.user.uid !== uid) return;
      const markers = deleted.exists && Array.isArray(deleted.data().items) ? deleted.data().items : [];
      DeletedOrders.saveLocal([...DeletedOrders.local(), ...markers]);
      const allOrders = Orders.mergeLists(
        orders.docs.map(doc=>({...doc.data(), id:doc.id, canonical:true})),
        inbox.docs.map(doc=>({...doc.data(), id:doc.id, fallbackInbox:true}))
      );
      const byUser = new Map();
      allOrders.forEach(order=>{
        if(!order.userId) return;
        if(!byUser.has(order.userId)) byUser.set(order.userId, []);
        byUser.get(order.userId).push(order);
      });
      this.members = users.docs.map(doc=>{
        const user = doc.data();
        const progress = Loyalty.progressFor(doc.id, byUser.get(doc.id) || []);
        return {id:doc.id, name:String(user.name || "Sin nombre"), email:String(user.email || ""),
          total:progress.total, rank:Loyalty.ranks[progress.rankIndex].color};
      }).sort((a,b)=>a.name.localeCompare(b.name, "es"));
      this.updatedAt = new Date();
    }catch(error){
      if(request !== this.requestId || !this.allowed() || state.user.uid !== uid) return;
      console.error("No se pudieron consultar usuarios por rango:", error);
      this.members = null;
      this.error = "No se pudieron consultar los usuarios y sus pedidos. Revisa los permisos de tu cuenta administradora y vuelve a intentar. No se muestran rangos con información incompleta.";
    }finally{
      if(request === this.requestId){
        this.loading = false;
        if(this.allowed() && state.user.uid === uid && state.privateTab === "ranks") this.render();
      }
    }
  },
  render(){
    const box = $("privateRanks");
    if(!box) return;
    if(!this.allowed()){ this.reset(); box.innerHTML = ""; return; }
    if(this.owner && this.owner !== state.user.uid) this.reset();
    const rank = Loyalty.ranks.find(item=>item.color === this.selected) || Loyalty.ranks[0];
    const index = Loyalty.ranks.indexOf(rank);
    const min = index * Loyalty.stampsPerRank;
    const range = index === Loyalty.ranks.length - 1 ? `${min} o más` : `${min} a ${min + Loyalty.stampsPerRank - 1}`;
    box.innerHTML = `<div class="private-card">
      <div class="between" style="flex-wrap:wrap">
        <h3>Rangos de clientes</h3>
        <button class="btn-mini" data-rank-action="refresh" ${this.loading ? "disabled" : ""}>${this.loading ? "Actualizando…" : "Actualizar usuarios"}</button>
      </div>
      <p class="small">Cada pedido entregado cuenta un sello. Bronce: 0–9, Plata: 10–19 y Oro: 20 o más.</p>
      <div class="private-actions" role="group" aria-label="Seleccionar rango">
        ${Loyalty.ranks.map(item=>`<button class="btn-mini ${item.color === rank.color ? "red" : ""}" data-rank-action="select" data-rank="${item.color}" aria-pressed="${item.color === rank.color}">${item.name} · ${this.members ? this.members.filter(user=>user.rank === item.color).length : "—"}</button>`).join("")}
      </div>
    </div>
    <div class="private-card">
      <div class="between" style="flex-wrap:wrap"><h3>Descuentos desde ${rank.name}</h3>
        <button class="btn-mini red" data-rank-action="create">Agregar descuento a ${rank.name}</button>
      </div>
      <p class="small">${rank.color === "gold" ? "Estos descuentos son exclusivos para Oro." : `Los descuentos de ${rank.name} también están disponibles para los rangos superiores.`} El cliente usa el código en el carrito.</p>
      <div id="rankDiscountList" class="stack mt12"></div>
    </div>
    <div class="private-card">
      <h3>Usuarios en ${rank.name}</h3>
      <p class="small">${range} pedidos entregados. Solo aparecen usuarios del rango seleccionado.</p>
      <label class="private-label" for="rankUserSearch">Buscar por nombre o correo</label>
      <input class="private-input" id="rankUserSearch" type="search" placeholder="Nombre o correo" value="${U.esc(this.query)}">
      <div id="rankUserList" class="stack mt12" aria-live="polite"></div>
      <p class="small mt12">${this.updatedAt && !this.loading && !this.error ? "Última actualización: " + this.updatedAt.toLocaleString("es-MX") + ". Usa Actualizar usuarios para consultar cambios." : ""}</p>
    </div>`;
    box.onclick = event=>{
      const button = event.target.closest("button[data-rank-action]");
      if(!button || !box.contains(button)) return;
      const action = button.dataset.rankAction;
      if(action === "refresh") this.load();
      if(action === "select"){
        this.selected = button.dataset.rank;
        this.query = "";
        this.render();
      }
      if(action === "create") this.newDiscount();
      if(action === "edit"){
        Private.tab("discounts");
        Private.editDiscount(button.dataset.discount);
      }
      if(action === "toggle") this.toggleDiscount(button.dataset.discount, button);
    };
    $("rankUserSearch").oninput = event=>{ this.query = event.target.value; this.renderUsers(); };
    this.renderDiscounts();
    this.renderUsers();
  },
  renderDiscounts(){
    const box = $("rankDiscountList");
    if(!box || !this.allowed()) return;
    const list = Discounts.clean(state.discounts).filter(discount=>discount.minRank === this.selected);
    box.innerHTML = list.map(discount=>`<div style="border-top:1px solid rgba(255,255,255,.13);padding-top:12px;overflow-wrap:anywhere">
      <strong>${U.esc(Discounts.label(discount))}</strong>
      <p class="small mt8">Compra mínima: ${U.money(discount.min)} · ${discount.active ? "Activo" : "Pausado"} · ${discount.showInCards ? "Visible en Tarjetas" : "No se muestra en Tarjetas"}</p>
      <div class="private-actions">
        <button class="btn-mini" data-rank-action="edit" data-discount="${U.esc(discount.id)}">Editar</button>
        <button class="btn-mini" data-rank-action="toggle" data-discount="${U.esc(discount.id)}">${discount.active ? "Pausar" : "Activar"}</button>
      </div>
    </div>`).join("") || '<p class="small">Todavía no hay descuentos asignados a este rango.</p>';
  },
  renderUsers(){
    const box = $("rankUserList");
    if(!box || !this.allowed()) return;
    if(this.loading){ box.textContent = "Consultando usuarios y pedidos…"; return; }
    if(this.error){ box.textContent = this.error; return; }
    if(!this.members){ box.textContent = "Pulsa Actualizar usuarios para consultar los rangos."; return; }
    const normalize = value=>String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const query = normalize(this.query.trim());
    const members = this.members.filter(user=>user.rank === this.selected && normalize(user.name + " " + user.email).includes(query));
    box.innerHTML = members.map(user=>`<div style="border-top:1px solid rgba(255,255,255,.13);padding-top:12px;overflow-wrap:anywhere">
      <strong>${U.esc(user.name)}</strong>
      <p class="small mt8">${U.esc(user.email || "Sin correo registrado")}</p>
      <p class="small">${user.total} pedidos entregados</p>
    </div>`).join("") || `<p class="small">${query ? "No hay usuarios que coincidan con la búsqueda en este rango." : "Todavía no hay usuarios en este rango."}</p>`;
  },
  newDiscount(){
    if(!this.allowed()) return;
    const rank = this.selected;
    Private.tab("discounts");
    Private.clearDiscount();
    $("dMinRank").value = rank;
    $("dShowInCards").checked = true;
    $("dCode").focus();
    U.toast("Elige el código y el descuento. El rango ya está seleccionado y será visible en Tarjetas.");
  },
  async toggleDiscount(id, button){
    if(!this.allowed()) return;
    button.disabled = true;
    try{
      await Discounts.save(state.discounts.map(discount=>discount.id === id ? {...discount, active:discount.active === false} : discount));
      if(this.allowed() && state.privateTab === "ranks") this.renderDiscounts();
      U.toast("Descuento actualizado.");
    }catch(error){
      console.error(error);
      U.toast("No se pudo actualizar el descuento. Vuelve a intentar.");
    }finally{ button.disabled = false; }
  }
};
