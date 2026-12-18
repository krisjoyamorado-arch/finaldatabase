/* Dashboard views and user interactions. */
(function () {
  "use strict";
  const app = window.Inventory;
  if (!app) return;
  const user = app.currentUser();
  if (!user) { location.replace("index.html"); return; }
  const state = app.state;
  const root = document.getElementById("view-container");
  const modalRoot = document.getElementById("modal-root");
  const toastRoot = document.getElementById("toast-region");
  let activeView = "overview";
  let reportType = "stock";
  let reportFrom = "";
  let reportTo = "";
  let sortField = "name", sortDirection = 1;
  let pendingExternalUpdate = false;
  const owner = app.isOwner(user);
  const e = app.escapeHtml;
  const money = (value) => Number(value || 0).toLocaleString(undefined,{maximumFractionDigits:2});
  const dateText = (date) => date ? new Date(`${date}T00:00:00`).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}) : "—";
  const statusClass = (status) => `status-${status.toLowerCase().replace(/\s+/g,"-")}`;
  const byDateDescending = (a,b) => new Date(b.date)-new Date(a.date);
  document.getElementById("user-name").textContent=user.name;
  document.getElementById("user-role").textContent=user.role;
  document.getElementById("user-avatar").textContent=(user.name||user.username).charAt(0).toUpperCase();
  document.getElementById("today-date").textContent=new Date().toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"});
  document.getElementById("logout-button").addEventListener("click",app.logout);
  window.addEventListener("afterprint",()=>document.body.classList.remove("printing-report"));
  if((getInitialAlertCount()||getInitialExpiryCount())&&!sessionStorage.getItem("premierStockAlertsShown")){
    sessionStorage.setItem("premierStockAlertsShown","true");
    window.setTimeout(()=>toast(`${getInitialAlertCount()} low-stock · ${getInitialExpiryCount()} expiry alert${getInitialExpiryCount()===1?"":"s"}.`,"warning"),250);
  }
  document.querySelectorAll(".owner-only").forEach((element)=>{if(!owner)element.hidden=true;});
  document.querySelectorAll(".owner-nav-label").forEach((el)=>{if(!owner)el.hidden=true;});
  document.querySelectorAll(".nav-item").forEach((button)=>button.addEventListener("click",()=>navigate(button.dataset.view)));
  document.getElementById("mobile-menu").addEventListener("click",(event)=>{
    const sidebar=document.getElementById("sidebar");
    const open=sidebar.classList.toggle("open");
    event.currentTarget.setAttribute("aria-expanded",String(open));
  });
  function toast(message,type) {
    const item=document.createElement("div");item.className=`toast ${type||"success"}`;item.textContent=message;toastRoot.appendChild(item);
    window.setTimeout(()=>item.remove(),3600);
  }
  function updateDatabaseStatus(){
    const badge=document.getElementById("database-status-badge");
    const description=document.getElementById("database-status-description");
    if(!badge||!description)return;
    const connected=app.serverStatus==="connected";
    const syncing=app.serverStatus==="syncing"||app.serverStatus==="connecting";
    badge.className=`status-badge ${connected?"status-in-stock":syncing?"status-expiring-soon":"status-low-stock"}`;
    badge.textContent=connected?"Online · PostgreSQL":syncing?"Synchronizing":"Offline · Local fallback";
    description.textContent=app.serverMessage;
  }
  window.addEventListener("inventory:persistence-error",(event)=>toast(event.detail.message,"error"));
  window.addEventListener("inventory:server-status",updateDatabaseStatus);
  window.addEventListener("inventory:updated",()=>{
    const focused=document.activeElement;
    const filterIds=["item-search","category-filter","status-filter","transaction-type","transaction-from","transaction-to"];
    const filtering=root.contains(focused)&&filterIds.includes(focused.id);
    const editing=((root.contains(focused)&&focused.matches("input,select,textarea"))&&!filtering)||modalRoot.contains(focused);
    if(editing){pendingExternalUpdate=true;toast("Inventory changed in another tab. Close or save your current form to refresh.","warning");return;}
    pendingExternalUpdate=false;
    if(activeView==="inventory"&&filtering)renderInventoryTable();
    else if(activeView==="transactions"&&filtering)renderTransactionTable();
    else render();
    toast("Inventory synced from another open tab.","info");
  });
  function notifyLowStock(item){
    if(Number(item.quantity)<=Number(item.minLevel))toast(`${item.name} is at or below its minimum stock level.`,"warning");
  }
  function heading(title,subtitle,actions="") {
    return `<div class="page-heading"><div><h1>${title}</h1><p>${subtitle}</p></div><div class="heading-actions">${actions}</div></div>`;
  }
  function setView(html,title) {
    root.innerHTML=html;document.getElementById("page-breadcrumb").textContent=title;
    document.querySelectorAll(".nav-item").forEach((button)=>button.classList.toggle("active",button.dataset.view===activeView));
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("mobile-menu").setAttribute("aria-expanded","false");
  }
  function navigate(view) {
    const ownerViews=["reports","users","settings"];
    if(ownerViews.includes(view)&&!owner){activeView="overview";toast("This section is available to the owner only.","error");render();return;}
    activeView=view;render();
  }
  function activeItems(){return state.items;}
  function getInitialAlertCount(){return state.items.filter((item)=>Number(item.quantity)<=Number(item.minLevel)).length;}
  function getInitialExpiryCount(){
    const threshold=Number(state.settings.expiryWarningDays||7),today=new Date().setHours(0,0,0,0);
    return state.items.filter((item)=>item.expiryDate&&Number(item.quantity)>0&&Math.ceil((new Date(`${item.expiryDate}T23:59:59`).getTime()-today)/86400000)<=threshold).length;
  }
  function getAlerts(){return state.items.filter((item)=>Number(item.quantity)<=Number(item.minLevel)).sort((a,b)=>(Number(a.quantity)-Number(a.minLevel))-(Number(b.quantity)-Number(b.minLevel)));}
  function expiryItems(){
    const maxDays=Number(state.settings.expiryWarningDays||7);
    return state.items.filter((item)=>item.expiryDate&&Number(item.quantity)>0).map((item)=>{
      const days=Math.ceil((new Date(`${item.expiryDate}T23:59:59`).getTime()-new Date().setHours(0,0,0,0))/86400000);
      return {...item,daysToExpiry:days};
    }).filter((item)=>item.daysToExpiry<=maxDays).sort((a,b)=>a.daysToExpiry-b.daysToExpiry);
  }
  function updateAlertCount(){document.getElementById("alert-count").textContent=String(getAlerts().length);}
  function renderOverview(){
    const items=activeItems(), low=getAlerts().length, out=items.filter((i)=>Number(i.quantity)<=0).length;
    const near=expiryItems().filter((i)=>i.daysToExpiry>=0).length, expired=expiryItems().filter((i)=>i.daysToExpiry<0).length;
    const cards=[
      ["Total items",items.length,"Unique inventory items","▦",""],
      ["Low stock",low,"At or below minimum","⌁","alert"],
      ["Out of stock",out,"Need replenishment","!","danger"],
      ["Near expiry",near,"Within warning window","◷","alert"],
      ["Expired",expired,"Review and log spoilage","×","danger"]
    ].map((card)=>`<article class="summary-card ${card[4]}"><div class="summary-top">${card[0]}<span class="summary-icon">${card[3]}</span></div><strong>${card[1]}</strong><small>${card[2]}</small></article>`).join("");
    const activity=state.activity.length?state.activity.slice(0,5).map((item)=>`<div class="activity-row"><span class="activity-symbol">${item.type==="in"?"↙":item.type==="out"?"↗":"•"}</span><div class="activity-copy"><b>${e(item.text)}</b><small>${new Date(item.date).toLocaleString()}</small></div></div>`).join(""):`<div class="empty-state"><span>◷</span><b>No recent activity yet</b><p>Stock changes will appear here.</p></div>`;
    const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setDate(d.getDate()-6+i);return d;});
    const chart=days.map((day)=>{
      const next=new Date(day);next.setDate(next.getDate()+1);
      const ins=state.transactions.filter((t)=>t.type==="in"&&new Date(t.date)>=day&&new Date(t.date)<next).reduce((sum,t)=>sum+Number(t.quantity),0);
      const outs=state.transactions.filter((t)=>t.type==="out"&&new Date(t.date)>=day&&new Date(t.date)<next).reduce((sum,t)=>sum+Number(t.quantity),0);
      const max=Math.max(ins,outs,1);
      return `<div class="chart-column"><div class="chart-bars"><span style="height:${Math.max(3,ins/max*90)}%"></span><span style="height:${Math.max(3,outs/max*90)}%"></span></div><label>${day.toLocaleDateString(undefined,{weekday:"short"})}</label></div>`;
    }).join("");
    const categories=app.categories.map((category)=>{
      const count=items.filter((item)=>item.category===category).length;
      return `<div class="category-row"><span>${category}</span><div class="category-track"><span style="width:${items.length?Math.max(count/items.length*100,count?4:0):0}%"></span></div><strong>${count}</strong></div>`;
    }).join("");
    const actions=owner?`<button class="button button-primary button-small" data-action="add-item">＋ Add item</button>`:`<button class="button button-primary button-small" data-action="transaction">＋ Log stock</button>`;
    setView(`${heading(`Good ${greeting()}, ${e(user.name.split(" ")[0])}`,"Here’s the stock picture for Premier Samgyupsal.",actions)}
      <div class="summary-grid">${cards}</div>
      <div class="dashboard-grid"><section class="panel"><div class="panel-heading"><div><h2>Stock movement</h2><p>Quantity logged in and out · last 7 days</p></div><button class="panel-link" data-view-link="transactions">View history →</button></div><div class="bar-chart">${chart}</div><div class="chart-legend"><span><i></i>Stock in</span><span><i></i>Stock out</span></div></section><section class="panel"><div class="panel-heading"><div><h2>Items by category</h2><p>Current inventory mix</p></div><button class="panel-link" data-view-link="inventory">View items →</button></div><div class="category-bars">${categories}</div></section></div>
      <section class="panel"><div class="panel-heading"><div><h2>Recent activity</h2><p>Latest stock changes</p></div><button class="panel-link" data-view-link="transactions">All transactions →</button></div><div class="activity-list">${activity}</div></section>`,"Overview");
    bindCommon();
  }
  function greeting(){const hour=new Date().getHours();return hour<12?"morning":hour<18?"afternoon":"evening";}
  function renderInventory(){
    const actions=owner?`<button class="button button-primary button-small" data-action="add-item">＋ Add item</button>`:`<button class="button button-primary button-small" data-action="transaction">＋ Log stock</button>`;
    setView(`${heading("Stock management","Manage your ingredients, side dishes, sauces, and supplies.",actions)}
      <div class="toolbar"><div class="toolbar-left"><div class="search-field"><input class="control-small" id="item-search" placeholder="Search inventory..." aria-label="Search inventory"></div><select class="control-small" id="category-filter" aria-label="Filter by category"><option value="">All categories</option>${app.categories.map((c)=>`<option>${c}</option>`).join("")}</select><select class="control-small" id="status-filter" aria-label="Filter by status"><option value="">All statuses</option><option>In stock</option><option>Low stock</option><option>Out of stock</option><option>Expiring soon</option><option>Expired</option></select></div><div class="toolbar-right"><span class="inline-note" id="item-count"></span></div></div>
      <div id="inventory-table"></div>`,"Stock management");
    document.getElementById("item-search").addEventListener("input",renderInventoryTable);
    document.getElementById("category-filter").addEventListener("change",renderInventoryTable);
    document.getElementById("status-filter").addEventListener("change",renderInventoryTable);
    renderInventoryTable();
    bindCommon();
  }
  function renderInventoryTable(){
    const query=document.getElementById("item-search").value.trim().toLowerCase();
    const category=document.getElementById("category-filter").value,status=document.getElementById("status-filter").value;
    const items=state.items.filter((item)=>(!query||[item.name,item.category,item.supplier].some((value)=>String(value).toLowerCase().includes(query)))&&(!category||item.category===category)&&(!status||app.itemStatus(item)===status)).sort((a,b)=>{
      const first=sortField==="status"?app.itemStatus(a):a[sortField],second=sortField==="status"?app.itemStatus(b):b[sortField];
      return String(first||"").localeCompare(String(second||""),undefined,{numeric:true})*sortDirection;
    });
    document.getElementById("item-count").textContent=`${items.length} item${items.length===1?"":"s"}`;
    const rows=items.map((item)=>`<tr><td>${e(item.name)}</td><td>${e(item.category)}</td><td>${money(item.quantity)} ${e(item.unit)}</td><td>${money(item.minLevel)} ${e(item.unit)}</td><td>${e(item.supplier||"—")}</td><td>${dateText(item.expiryDate)}</td><td><span class="status-badge ${statusClass(app.itemStatus(item))}">${app.itemStatus(item)}</span></td><td><div class="row-actions">${owner?`<button class="icon-button" title="Edit ${e(item.name)}" data-action="edit-item" data-id="${e(item.id)}">✎</button><button class="icon-button" title="Delete ${e(item.name)}" data-action="delete-item" data-id="${e(item.id)}">×</button>`:"—"}</div></td></tr>`).join("");
    document.getElementById("inventory-table").innerHTML=items.length?`<div class="table-wrap"><table class="data-table"><thead><tr>${[["name","Item"],["category","Category"],["quantity","On hand"],["minLevel","Minimum"],["supplier","Supplier"],["expiryDate","Expiry"],["status","Status"],["actions","Actions"]].map(([key,label])=>`<th>${key==="actions"?label:`<button class="table-sort" data-sort="${key}">${label} ↕</button>`}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div><div class="table-footer"><span>Showing ${items.length} inventory item${items.length===1?"":"s"}</span><span>Sorted by ${e(sortField)} ${sortDirection===1?"↑":"↓"}</span></div>`:`<div class="panel empty-state"><span>▦</span><b>No inventory items found</b><p>Try a different search, or add an item to get started.</p>${owner?`<button class="button button-primary button-small" data-action="add-item">＋ Add item</button>`:""}</div>`;
    document.querySelectorAll("[data-sort]").forEach((button)=>button.addEventListener("click",()=>{const field=button.dataset.sort;sortDirection=sortField===field?-sortDirection:1;sortField=field;renderInventoryTable();}));
    bindActionButtons(document.getElementById("inventory-table"));
  }
  function renderTransactions(){
    const action=`<button class="button button-primary button-small" data-action="transaction">＋ New transaction</button>`;
    setView(`${heading("Stock in / stock out","Record deliveries and kitchen usage to keep your quantities current.",action)}
      <div class="two-column"><section class="panel form-panel"><div class="panel-heading"><div><h2>Log a stock movement</h2><p>Quantities update automatically after saving.</p></div></div>${transactionForm()}</section><section class="panel"><div class="panel-heading"><div><h2>Transaction notes</h2><p>Every stock movement is kept in history.</p></div></div><div class="activity-list"><div class="activity-row"><span class="activity-symbol">↙</span><div class="activity-copy"><b>Stock in</b><small>Record supplier deliveries or replenishment.</small></div></div><div class="activity-row"><span class="activity-symbol">↗</span><div class="activity-copy"><b>Stock out</b><small>Record kitchen usage. Over-deduction is blocked.</small></div></div><div class="activity-row"><span class="activity-symbol">!</span><div class="activity-copy"><b>Spoilage</b><small>Use expiry monitoring to record waste separately.</small></div></div></div></section></div>
      <section class="panel" style="margin-top:14px"><div class="panel-heading"><div><h2>Transaction history</h2><p>Review stock activity and filter by date or type.</p></div></div><div class="toolbar"><div class="history-filters"><select class="control-small" id="transaction-type"><option value="">All types</option><option value="in">Stock in</option><option value="out">Stock out</option><option value="waste">Spoilage</option></select><input class="control-small" type="date" id="transaction-from" aria-label="Transactions from date"><input class="control-small" type="date" id="transaction-to" aria-label="Transactions to date"></div></div><div id="transactions-table"></div></section>`,"Stock in / stock out");
    bindTransactionForm();
    ["transaction-type","transaction-from","transaction-to"].forEach((id)=>document.getElementById(id).addEventListener("change",renderTransactionTable));
    renderTransactionTable();bindCommon();
  }
  function transactionFields(defaultItemId,defaultType,defaultWaste){
    const items=state.items;
    return `<div class="form-grid"><div class="form-field full"><label for="txn-item">Inventory item</label><select class="control-small" id="txn-item" name="itemId" required><option value="">Choose an item...</option>${items.map((item)=>`<option value="${e(item.id)}" ${item.id===defaultItemId?"selected":""}>${e(item.name)} · ${money(item.quantity)} ${e(item.unit)} on hand</option>`).join("")}</select></div><div class="form-field"><label for="txn-type">Movement</label><select class="control-small" id="txn-type" name="type"><option value="in" ${!defaultType||defaultType==="in"?"selected":""}>Stock in</option><option value="out" ${defaultType==="out"?"selected":""}>Stock out</option></select></div><div class="form-field"><label for="txn-quantity">Quantity</label><input class="control-small" id="txn-quantity" name="quantity" type="number" step="0.001" min="0.001" required placeholder="e.g. 5"></div><div class="form-field full" data-expiry-field ${defaultType==="out"?"hidden":""}><label for="txn-expiry">New delivery expiry date</label><input class="control-small" id="txn-expiry" name="expiryDate" type="date"><p class="form-help" data-expiry-help>Optional. Enter the new delivery's expiry date to update this item.</p></div><div class="form-field full"><label for="txn-note">Note (optional)</label><input class="control-small" id="txn-note" name="note" maxlength="100" placeholder="${defaultWaste?"Spoilage due to expiry":"Delivery or kitchen usage"}"></div></div><p class="form-help">${defaultWaste?"This will be recorded as stock out and included in the waste report.":"Stock out quantities cannot exceed the current on-hand amount."}</p>`;
  }
  function transactionForm(){
    return `<form id="transaction-form">${transactionFields()}<div class="form-actions"><button class="button button-primary button-small" type="submit">Save transaction</button></div></form>`;
  }
  function bindTransactionForm(defaultWaste){
    const form=document.getElementById("transaction-form");if(!form)return;
    const expiryField=form.querySelector("[data-expiry-field]");
    const expiryInput=form.elements.expiryDate;
    const expiryHelp=form.querySelector("[data-expiry-help]");
    function updateExpiryField(){
      const isStockIn=form.elements.type.value==="in";
      const item=state.items.find((entry)=>entry.id===form.elements.itemId.value);
      const existingExpiry=item&&item.expiryDate?new Date(`${item.expiryDate}T23:59:59`).getTime():NaN;
      const today=new Date().setHours(0,0,0,0);
      const expired=Number.isFinite(existingExpiry)&&existingExpiry<today;
      expiryField.hidden=!isStockIn;
      expiryInput.required=Boolean(isStockIn&&expired);
      expiryHelp.textContent=expired&&isStockIn
        ?"Required: this item is expired. Enter the new delivery's expiry date to restock it."
        :"Optional. Enter the new delivery's expiry date to update this item.";
    }
    form.elements.type.addEventListener("change",updateExpiryField);
    form.elements.itemId.addEventListener("change",updateExpiryField);
    updateExpiryField();
    form.addEventListener("submit",(event)=>{
      event.preventDefault();const data=new FormData(form),item=state.items.find((i)=>i.id===data.get("itemId"));
      if(!item){toast("Choose an inventory item first.","error");return;}
      const type=data.get("type"),expiryDate=String(data.get("expiryDate")||"");
      if(expiryDate&&(!validDate(expiryDate)||new Date(`${expiryDate}T00:00:00`).setHours(0,0,0,0)<new Date().setHours(0,0,0,0))){toast("Enter a valid expiry date that is today or later.","error");return;}
      try{app.recordTransaction(item,type,Number(data.get("quantity")),data.get("note"),null,defaultWaste,expiryDate);toast(defaultWaste?"Spoilage recorded.":"Stock transaction saved.");notifyLowStock(item);render();}
      catch(error){toast(error.message,"error");}
    });
  }
  function renderTransactionTable(){
    const type=document.getElementById("transaction-type").value,from=document.getElementById("transaction-from").value,to=document.getElementById("transaction-to").value;
    const transactions=state.transactions.slice().sort(byDateDescending).filter((txn)=>{
      const day=new Date(txn.date).toISOString().slice(0,10);
      return (!type||(type==="waste"?txn.isWaste:txn.type===type&&!txn.isWaste))&&(!from||day>=from)&&(!to||day<=to);
    });
    document.getElementById("transactions-table").innerHTML=transactions.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Date &amp; time</th><th>Item</th><th>Type</th><th>Quantity</th><th>Note</th><th>Recorded by</th></tr></thead><tbody>${transactions.map((txn)=>`<tr><td>${new Date(txn.date).toLocaleString()}</td><td>${e(txn.itemName)}</td><td><span class="status-badge ${txn.isWaste?"status-expired":txn.type==="in"?"status-in-stock":"status-low-stock"}">${txn.isWaste?"Spoilage":txn.type==="in"?"Stock in":"Stock out"}</span></td><td>${txn.type==="in"?"+":"−"}${money(txn.quantity)} ${e((state.items.find((i)=>i.id===txn.itemId)||{}).unit||"")}</td><td>${e(txn.note||"—")}</td><td>${e(txn.recordedBy||"Demo")}</td></tr>`).join("")}</tbody></table></div><div class="table-footer"><span>${transactions.length} transaction${transactions.length===1?"":"s"}</span></div>`:`<div class="empty-state"><span>↕</span><b>No matching transactions</b><p>Stock movements will appear here.</p></div>`;
  }
  function renderAlerts(){
    const alerts=getAlerts();
    const body=alerts.length?`<div class="alert-list">${alerts.map((item)=>`<article class="alert-card ${Number(item.quantity)<=0?"critical":""}"><span class="alert-icon">${Number(item.quantity)<=0?"!":"⌁"}</span><div class="alert-body"><b>${e(item.name)} <span class="status-badge ${statusClass(app.itemStatus(item))}">${app.itemStatus(item)}</span></b><small>${e(item.category)} · Minimum level is ${money(item.minLevel)} ${e(item.unit)} · Supplier: ${e(item.supplier||"not set")}</small></div><div class="alert-quantity">${money(item.quantity)} ${e(item.unit)}<small>on hand</small></div><button class="button button-secondary button-small" data-action="quick-in" data-id="${e(item.id)}">＋ Restock</button></article>`).join("")}</div>`:`<div class="panel empty-state"><span>✓</span><b>All clear — no low-stock items</b><p>Items at or below their minimum level will appear here.</p></div>`;
    setView(`${heading("Low-stock alerts","Prioritized items that need replenishment.",`<span class="status-badge ${alerts.length?"status-low-stock":"status-in-stock"}">${alerts.length} alert${alerts.length===1?"":"s"}</span>`)}${body}`,"Low-stock alerts");bindCommon();
  }
  function renderExpiry(){
    const warningDays=Number(state.settings.expiryWarningDays||7),items=expiryItems();
    const body=items.length?`<div class="alert-list">${items.map((item)=>`<article class="alert-card ${item.daysToExpiry<0?"critical":"expiry"}"><span class="alert-icon">${item.daysToExpiry<0?"×":"◷"}</span><div class="alert-body"><b>${e(item.name)} <span class="status-badge ${statusClass(item.daysToExpiry<0?"Expired":"Expiring soon")}">${item.daysToExpiry<0?"Expired":item.daysToExpiry===0?"Expires today":`Expires in ${item.daysToExpiry} day${item.daysToExpiry===1?"":"s"}`}</span></b><small>${e(item.category)} · Expiry ${dateText(item.expiryDate)} · ${money(item.quantity)} ${e(item.unit)} available</small></div><div class="alert-quantity">${dateText(item.expiryDate)}<small>${item.daysToExpiry<0?`${Math.abs(item.daysToExpiry)} days overdue`:"expiry date"}</small></div>${item.daysToExpiry<0?`<button class="button button-secondary button-small" data-action="spoilage" data-id="${e(item.id)}">Log spoilage</button>`:""}</article>`).join("")}</div>`:`<div class="panel empty-state"><span>◷</span><b>No items near expiry</b><p>Items expiring within ${warningDays} days will appear here.</p></div>`;
    setView(`${heading("Expiry monitoring",`Items expiring within ${warningDays} days, plus anything already expired.`,owner?`<button class="button button-secondary button-small" data-view-link="settings">⚙ Warning settings</button>`:"")}${body}`,"Expiry monitoring");bindCommon();
  }
  function renderReports(){
    if(!owner){renderDenied();return;}
    setView(`${heading("Reports","Review stock, usage, waste, and alert activity.",`<button class="button button-secondary button-small" data-action="export-csv">↓ Export CSV</button><button class="button button-primary button-small" data-action="print">⎙ Print report</button>`)}
      <div class="report-tabs">${[["stock","Stock summary"],["usage","Usage summary"],["waste","Waste report"],["alerts","Low stock & expiry"]].map(([key,label])=>`<button class="report-tab ${reportType===key?"active":""}" data-report="${key}">${label}</button>`).join("")}</div>
      <section class="panel"><div class="report-tools"><div class="form-field"><label for="report-from">From</label><input class="control-small" type="date" id="report-from" value="${e(reportFrom)}"></div><div class="form-field"><label for="report-to">To</label><input class="control-small" type="date" id="report-to" value="${e(reportTo)}"></div><button class="button button-primary button-small" id="apply-report">Apply dates</button><span class="inline-note">Dates apply to transaction-based reports.</span></div><p class="form-error" id="report-error" role="alert" aria-live="polite"></p><div class="report-result" id="report-result"></div></section>`,"Reports");
    document.getElementById("report-from").addEventListener("input",(event)=>{reportFrom=event.target.value;});
    document.getElementById("report-to").addEventListener("input",(event)=>{reportTo=event.target.value;});
    document.querySelectorAll("[data-report]").forEach((button)=>button.addEventListener("click",()=>{reportType=button.dataset.report;renderReports();}));
    document.getElementById("apply-report").addEventListener("click",()=>{
      const error=document.getElementById("report-error");
      if(reportFrom&&reportTo&&reportFrom>reportTo){error.textContent="The From date must be on or before the To date.";document.getElementById("report-result").innerHTML="";return;}
      error.textContent="";
      renderReportResult();
    });
    document.querySelector('[data-action="export-csv"]').addEventListener("click",exportReport);
    document.querySelector('[data-action="print"]').addEventListener("click",()=>{
      document.body.classList.add("printing-report");
      window.print();
    });
    renderReportResult();
  }
  function reportTransactions(){
    const from=document.getElementById("report-from").value,to=document.getElementById("report-to").value;
    return state.transactions.filter((txn)=>{const day=localDateKey(new Date(txn.date));return (!from||day>=from)&&(!to||day<=to);});
  }
  function localDateKey(date){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;}
  function renderReportResult(){
    const transactions=reportTransactions(),items=state.items;
    let html="";
    if(reportType==="stock"){
      const total=items.reduce((sum,item)=>sum+Number(item.quantity),0);
      html=`<div class="report-kpis"><div class="report-kpi"><small>Inventory items</small><b>${items.length}</b></div><div class="report-kpi"><small>Total on hand</small><b>${money(total)}</b></div><div class="report-kpi"><small>Needs attention</small><b>${items.filter((i)=>["Low stock","Out of stock"].includes(app.itemStatus(i))).length}</b></div></div>${makeItemTable(items)}`;
    }else if(reportType==="usage"){
      const usage=transactions.filter((txn)=>txn.type==="out"&&!txn.isWaste);
      html=transactionReportTable(usage,"Stock usage",money(usage.reduce((sum,t)=>sum+Number(t.quantity),0)));
    }else if(reportType==="waste"){
      const waste=transactions.filter((txn)=>txn.isWaste);
      html=transactionReportTable(waste,"Logged spoilage",money(waste.reduce((sum,t)=>sum+Number(t.quantity),0)));
    }else{
      const flagged=items.filter((item)=>["Low stock","Out of stock","Expired","Expiring soon"].includes(app.itemStatus(item)));
      html=`<div class="report-kpis"><div class="report-kpi"><small>Low / out of stock</small><b>${items.filter((i)=>Number(i.quantity)<=Number(i.minLevel)).length}</b></div><div class="report-kpi"><small>Near expiry</small><b>${expiryItems().filter((i)=>i.daysToExpiry>=0).length}</b></div><div class="report-kpi"><small>Expired</small><b>${expiryItems().filter((i)=>i.daysToExpiry<0).length}</b></div></div>${makeItemTable(flagged)}`;
    }
    document.getElementById("report-result").innerHTML=html;
  }
  function makeItemTable(items){
    return items.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Item</th><th>Category</th><th>Quantity</th><th>Minimum</th><th>Supplier</th><th>Expiry</th><th>Status</th></tr></thead><tbody>${items.map((item)=>`<tr><td>${e(item.name)}</td><td>${e(item.category)}</td><td>${money(item.quantity)} ${e(item.unit)}</td><td>${money(item.minLevel)} ${e(item.unit)}</td><td>${e(item.supplier||"—")}</td><td>${dateText(item.expiryDate)}</td><td><span class="status-badge ${statusClass(app.itemStatus(item))}">${app.itemStatus(item)}</span></td></tr>`).join("")}</tbody></table></div>`:`<div class="empty-state"><span>▤</span><b>No report rows</b><p>No inventory data matches this report.</p></div>`;
  }
  function transactionReportTable(transactions,label,total){
    return `<div class="report-kpis"><div class="report-kpi"><small>${label}</small><b>${transactions.length}</b></div><div class="report-kpi"><small>Total quantity</small><b>${total}</b></div></div>${transactions.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Item</th><th>Quantity</th><th>Note</th></tr></thead><tbody>${transactions.slice().sort(byDateDescending).map((txn)=>`<tr><td>${new Date(txn.date).toLocaleString()}</td><td>${e(txn.itemName)}</td><td>${money(txn.quantity)} ${(state.items.find((i)=>i.id===txn.itemId)||{}).unit||""}</td><td>${e(txn.note||"—")}</td></tr>`).join("")}</tbody></table></div>`:`<div class="empty-state"><span>▤</span><b>No matching transactions</b><p>Try a different date range.</p></div>`}`;
  }
  function exportReport(){
    if(reportFrom&&reportTo&&reportFrom>reportTo){toast("The From date must be on or before the To date.","error");return;}
    const rows=[["Report",reportType],["Generated",new Date().toLocaleString()]];
    if(reportType==="stock"||reportType==="alerts"){
      rows.push(["Item","Category","Quantity","Unit","Minimum","Supplier","Expiry","Status"]);
      const items=reportType==="stock"?state.items:state.items.filter((item)=>["Low stock","Out of stock","Expired","Expiring soon"].includes(app.itemStatus(item)));
      items.forEach((item)=>rows.push([item.name,item.category,item.quantity,item.unit,item.minLevel,item.supplier,item.expiryDate,app.itemStatus(item)]));
    }else{
      rows.push(["Date","Item","Movement","Quantity","Note"]);
      reportTransactions().filter((txn)=>reportType==="usage"?txn.type==="out"&&!txn.isWaste:txn.isWaste).forEach((txn)=>rows.push([txn.date,txn.itemName,txn.isWaste?"Spoilage":txn.type,txn.quantity,(state.items.find((item)=>item.id===txn.itemId)||{}).unit||"",txn.note]));
    }
    if(reportType==="usage"||reportType==="waste")rows[2]=["Date","Item","Movement","Quantity","Unit","Note"];
    const csv="\uFEFF"+rows.map((row)=>row.map((cell)=>`"${String(cell==null?"":cell).replace(/"/g,'""')}"`).join(",")).join("\r\n");
    const link=document.createElement("a");const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));link.href=url;link.download=`premier-${reportType}-report-${localDateKey(new Date())}.csv`;link.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);toast("CSV report exported.");
  }
  function renderUsers(){
    if(!owner){renderDenied();return;}
    const rows=state.users.map((account)=>`<div class="user-row"><span class="user-avatar">${e(account.name.charAt(0).toUpperCase())}</span><div><b>${e(account.name)}</b><small>@${e(account.username)}</small></div><span class="user-role-chip">${e(account.role)}</span>${account.id===user.id?`<span class="inline-note">You</span>`:`<button class="icon-button" title="Delete ${e(account.username)}" data-action="delete-user" data-id="${e(account.id)}">×</button>`}</div>`).join("");
    setView(`${heading("User accounts","Create and manage Owner and Staff access.",`<button class="button button-primary button-small" data-action="add-user">＋ Add user</button>`)}<section class="panel"><div class="panel-heading"><div><h2>Team access</h2><p>Passwords are stored locally in this browser for this offline demo.</p></div></div><div class="user-list">${rows}</div></section><section class="panel" style="margin-top:14px"><div class="panel-heading"><div><h2>Role permissions</h2><p>Access is limited by the assigned role.</p></div></div><div class="two-column"><div class="activity-row"><span class="user-role-chip">Owner</span><div class="activity-copy"><b>Full access</b><small>Inventory, stock movements, alerts, reports, user management, and settings.</small></div></div><div class="activity-row"><span class="user-role-chip">Staff</span><div class="activity-copy"><b>Kitchen access</b><small>View inventory, log stock in/out, and view low-stock and expiry alerts.</small></div></div></div></section>`,"User accounts");bindCommon();
  }
  function renderSettings(){
    if(!owner){renderDenied();return;}
    const connected=app.serverStatus==="connected";
    const syncing=app.serverStatus==="syncing"||app.serverStatus==="connecting";
    const statusText=connected?"Online · PostgreSQL":syncing?"Synchronizing":"Offline · Local fallback";
    const syncHelp=location.protocol==="file:"
      ?"This file-based session only saves data in this browser and cannot synchronize to a shared database."
      :"Offline edits are kept in this browser and automatically synchronized when the shared database becomes reachable.";
    setView(`${heading("Settings","Configure expiry alerts and inventory preferences.", "")}<section class="panel"><div class="panel-heading"><div><h2>Database status</h2><p id="database-status-description">${e(app.serverMessage)}</p></div><span class="status-badge ${connected?"status-in-stock":syncing?"status-expiring-soon":"status-low-stock"}" id="database-status-badge">${statusText}</span></div><p class="form-help">${syncHelp}</p></section><section class="panel" style="margin-top:14px"><div class="panel-heading"><div><h2>Inventory preferences</h2><p>This setting is shared with the inventory and alert views.</p></div></div><form class="settings-row" id="settings-form"><div><label for="warning-days"><b>Expiry warning window</b></label><small>Flag items expiring within this many days.</small></div><div class="settings-control"><input class="control-small" type="number" id="warning-days" min="1" max="365" step="1" value="${Number(state.settings.expiryWarningDays||7)}" aria-label="Expiry warning days" required><button class="button button-primary button-small" type="submit">Save</button></div></form></section><section class="panel" style="margin-top:14px"><div class="panel-heading"><div><h2>Demo data</h2><p>Restore the sample items, users, transactions, and default preferences.</p></div></div><div class="settings-row"><div><b>Reset demo data</b><small>This replaces the currently loaded data. When online, it also replaces shared database data.</small></div><button class="button danger-button button-small" data-action="reset-data">Reset demo data</button></div></section>`,"Settings");
    document.getElementById("settings-form").addEventListener("submit",async(event)=>{
      event.preventDefault();
      const value=Number(document.getElementById("warning-days").value);
      if(!Number.isInteger(value)||value<1||value>365){toast("Enter a whole number between 1 and 365 days.","error");return;}
      state.settings.expiryWarningDays=value;
      try{await app.save();toast("Expiry warning setting saved.");renderSettings();}
      catch(error){toast(`Could not save setting: ${error.message}`,"error");}
    });
    bindCommon();
  }
  function renderDenied(){setView(`${heading("Access restricted","This section is available to the owner role only.")}<div class="access-denied"><span class="step-icon">♙</span><h2>Owner access required</h2><p>Ask an owner to review this section with you.</p><button class="button button-primary button-small" data-view-link="overview">Back to overview</button></div>`, "Access restricted");bindCommon();}
  function modal(title,subtitle,body,submitLabel,onSubmit,danger) {
    modalRoot.innerHTML=`<div class="modal-root-backdrop"><section class="app-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><h2 id="modal-title">${title}</h2><p>${subtitle}</p><form id="app-modal-form">${body}<div class="modal-actions"><button type="button" class="button button-secondary button-small" data-modal-cancel>Cancel</button><button class="button ${danger?"danger-button":"button-primary"} button-small" type="submit">${submitLabel}</button></div></form></section></div>`;
    const backdrop=modalRoot.querySelector(".modal-root-backdrop");
    backdrop.addEventListener("click",(event)=>{if(event.target===backdrop)closeModal();});
    modalRoot.querySelector("[data-modal-cancel]").addEventListener("click",closeModal);
    modalRoot.querySelector("form").addEventListener("submit",(event)=>{event.preventDefault();onSubmit(new FormData(event.currentTarget));});
    modalRoot.querySelector("input,select")?.focus();
    document.addEventListener("keydown",escapeModal);
  }
  function escapeModal(event){if(event.key==="Escape")closeModal();}
  function closeModal(){modalRoot.innerHTML="";document.removeEventListener("keydown",escapeModal);if(pendingExternalUpdate){pendingExternalUpdate=false;render();}}
  function itemFields(item){
    const existing=item||{};
    return `<div class="form-grid"><div class="form-field full"><label>Item name</label><input class="control-small" name="name" required maxlength="60" value="${e(existing.name||"")}" placeholder="e.g. Pork Belly"></div><div class="form-field"><label>Category</label><select class="control-small" name="category" required>${app.categories.map((category)=>`<option ${existing.category===category?"selected":""}>${category}</option>`).join("")}</select></div><div class="form-field"><label>Unit</label><input class="control-small" name="unit" required maxlength="15" value="${e(existing.unit||"")}" placeholder="kg, pcs, L"></div><div class="form-field"><label>Quantity on hand</label><input class="control-small" name="quantity" type="number" min="0" step="0.001" required value="${existing.quantity??""}"></div><div class="form-field"><label>Minimum level</label><input class="control-small" name="minLevel" type="number" min="0" step="0.001" required value="${existing.minLevel??""}"></div><div class="form-field full"><label>Supplier</label><input class="control-small" name="supplier" maxlength="80" value="${e(existing.supplier||"")}" placeholder="Supplier name"></div><div class="form-field full"><label>Expiry date (optional)</label><input class="control-small" name="expiryDate" type="date" value="${e(existing.expiryDate||"")}"></div></div>`;
  }
  function showItemModal(item){
    if(!owner)return;
    modal(item?"Edit inventory item":"Add inventory item","Enter valid item details. Item names must be unique.",itemFields(item),item?"Save changes":"Add item",(data)=>{
      const name=String(data.get("name")).trim();
      const duplicate=state.items.some((entry)=>entry.name.toLowerCase()===name.toLowerCase()&&(!item||entry.id!==item.id));
      if(!name||duplicate){toast(duplicate?"An item with that name already exists.":"Item name is required.","error");return;}
      const quantity=Number(data.get("quantity")),minLevel=Number(data.get("minLevel")),expiryDate=String(data.get("expiryDate")||"");
      if(!Number.isFinite(quantity)||quantity<0||!Number.isFinite(minLevel)||minLevel<0){toast("Quantity and minimum level must be zero or greater.","error");return;}
      if(expiryDate&&!validDate(expiryDate)){toast("Enter a valid expiry date.","error");return;}
      const values={name,category:data.get("category"),unit:String(data.get("unit")).trim(),quantity,minLevel,supplier:String(data.get("supplier")).trim(),expiryDate};
      if(item){
        const currentItem=state.items.find((entry)=>entry.id===item.id);
        if(!currentItem){toast("This item was removed in another tab. Refresh and try again.","error");return;}
        Object.assign(currentItem,values);app.addActivity(`Item updated · ${name}`,"info");toast("Inventory item updated.");
      }
      else{const created={...values,id:`item-${Date.now()}`,createdAt:new Date().toISOString()};state.items.push(created);app.addActivity(`Item added · ${name}`,"info");toast("Inventory item added.");}
      app.save();closeModal();render();
    });
  }
  function validDate(value){const parts=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);if(!parts)return false;const year=Number(parts[1]),month=Number(parts[2]),day=Number(parts[3]),date=new Date(year,month-1,day);return date.getFullYear()===year&&date.getMonth()===month-1&&date.getDate()===day;}
  function confirmModal(title,message,label,onConfirm,danger){
    modal(title,message,`<p class="form-help">This action cannot be undone.</p>`,label,()=>{onConfirm();closeModal();},danger);
  }
  function deleteItem(id){
    const item=state.items.find((entry)=>entry.id===id);if(!item)return;
    confirmModal("Delete inventory item?",`Delete ${e(item.name)}? Its historical transactions will remain in the reports.`, "Delete item",()=>{
      state.items=state.items.filter((entry)=>entry.id!==id);app.addActivity(`Item deleted · ${item.name}`,"info");app.save();toast("Inventory item deleted.");render();
    },true);
  }
  function addUser(){
    modal("Add team member","Create a local Owner or Staff account.",`<div class="form-grid"><div class="form-field full"><label>Full name</label><input class="control-small" name="name" required maxlength="60"></div><div class="form-field"><label>Username</label><input class="control-small" name="username" required minlength="3" maxlength="30" autocomplete="off"></div><div class="form-field"><label>Role</label><select class="control-small" name="role"><option>Staff</option><option>Owner</option></select></div><div class="form-field full"><label>Password (at least 6 characters)</label><input class="control-small" name="password" type="password" required minlength="6" autocomplete="new-password"></div></div>`,`Create account`,(data)=>{
      const name=String(data.get("name")).trim(),username=String(data.get("username")).trim(),password=String(data.get("password"));
      if(state.users.some((entry)=>entry.username.toLowerCase()===username.toLowerCase())){toast("That username is already in use.","error");return;}
      if(username.length<3||password.length<6){toast("Username needs 3 characters and password needs 6.","error");return;}
      state.users.push({id:`user-${Date.now()}`,name,username,password,role:data.get("role")});app.save();app.addActivity(`User account created · ${username}`,"info");app.save();closeModal();toast("User account created.");render();
    });
  }
  function deleteUser(id){
    const account=state.users.find((entry)=>entry.id===id);if(!account||account.id===user.id)return;
    confirmModal("Delete user account?",`Remove the ${account.role} account “${e(account.username)}”?`,"Delete user",()=>{
      state.users=state.users.filter((entry)=>entry.id!==id);app.addActivity(`User account removed · ${account.username}`,"info");app.save();toast("User account removed.");render();
    },true);
  }
  function logSpoilage(id){
    const item=state.items.find((entry)=>entry.id===id);if(!item)return;
    modal("Log expired stock as spoilage",`${e(item.name)} · ${money(item.quantity)} ${e(item.unit)} currently on hand.`,transactionFields(id,"out",true),"Log spoilage",(data)=>{
      const quantity=Number(data.get("quantity"));
      const currentItem=state.items.find((entry)=>entry.id===item.id);
      if(!currentItem){toast("This item was removed in another tab. Refresh and try again.","error");return;}
      try{app.recordTransaction(currentItem,"out",quantity,data.get("note")||"Expired stock spoilage",null,true);closeModal();toast("Spoilage recorded in waste report.");notifyLowStock(currentItem);render();}
      catch(error){toast(error.message,"error");}
    },true);
  }
  function quickStockIn(id){
    activeView="transactions";renderTransactions();
    const select=document.getElementById("txn-item"),type=document.getElementById("txn-type");select.value=id;select.dispatchEvent(new Event("change",{bubbles:true}));type.value="in";type.dispatchEvent(new Event("change",{bubbles:true}));document.getElementById("txn-quantity").focus();
    toast("Enter the delivery quantity to restock this item.","warning");
  }
  function bindActionButtons(container){
    (container||root).querySelectorAll("[data-action]").forEach((button)=>{
      if(button.dataset.actionBound)return;
      button.dataset.actionBound="true";
      button.addEventListener("click",()=>handleAction(button.dataset.action,button.dataset.id));
    });
  }
  function handleAction(action,id){
    if(action==="add-item")showItemModal(null);
    else if(action==="edit-item")showItemModal(state.items.find((item)=>item.id===id));
    else if(action==="delete-item")deleteItem(id);
    else if(action==="transaction")navigate("transactions");
    else if(action==="quick-in")quickStockIn(id);
    else if(action==="spoilage")logSpoilage(id);
    else if(action==="add-user")addUser();
    else if(action==="delete-user")deleteUser(id);
    else if(action==="reset-data")modal("Replace inventory with demo data?","This replaces all current items, transactions, and users. If the database is online, the replacement will synchronize to every device and overwrite shared records. Only continue if the shared inventory is intended to be reset.",`<div class="form-field"><label for="reset-confirm">Type RESET to confirm</label><input class="control-small" id="reset-confirm" name="confirmation" autocomplete="off" required pattern="RESET"></div>`,"Replace data",(data)=>{if(data.get("confirmation")!=="RESET"){toast("Type RESET exactly to confirm.","error");return;}app.reset();closeModal();toast("Demo data restored.");render();},true);
    else if(action==="export-csv")exportReport();
    else if(action==="print")window.print();
  }
  function bindCommon(){
    bindActionButtons();
    root.querySelectorAll("[data-view-link]").forEach((button)=>button.addEventListener("click",()=>navigate(button.dataset.viewLink)));
  }
  function render(){
    pendingExternalUpdate=false;
    updateAlertCount();
    if(activeView==="overview")renderOverview();
    else if(activeView==="inventory")renderInventory();
    else if(activeView==="transactions")renderTransactions();
    else if(activeView==="alerts")renderAlerts();
    else if(activeView==="expiry")renderExpiry();
    else if(activeView==="reports")renderReports();
    else if(activeView==="users")renderUsers();
    else if(activeView==="settings")renderSettings();
  }
  render();
})();
