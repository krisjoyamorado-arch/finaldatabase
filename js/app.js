/* Shared persistence, demo data, authentication, and landing-page login. */
(function () {
  "use strict";
  const STORE_KEY = "premierSamgyupsalInventory_v1";
  const SESSION_KEY = "premierSamgyupsalSession_v1";
  const DATABASE_NAME = "PremierSamgyupsalInventory";
  const DATABASE_VERSION = 1;
  const DATABASE_STORE = "appState";
  const DATABASE_RECORD = "current";
  const categories = ["Meat", "Side Dish", "Sauce", "Supplies", "Beverage"];
  const dateOffset = (days) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const seedItems = [
    {name:"Pork Belly",category:"Meat",unit:"kg",quantity:18.5,minLevel:8,supplier:"Davao Meat Hub",expiryDate:dateOffset(12)},
    {name:"Beef Short Ribs",category:"Meat",unit:"kg",quantity:7,minLevel:6,supplier:"Davao Meat Hub",expiryDate:dateOffset(8)},
    {name:"Chicken",category:"Meat",unit:"kg",quantity:10,minLevel:7,supplier:"Golden Poultry",expiryDate:dateOffset(5)},
    {name:"Kimchi",category:"Side Dish",unit:"kg",quantity:12,minLevel:5,supplier:"Seoul Foods Davao",expiryDate:dateOffset(18)},
    {name:"Lettuce",category:"Side Dish",unit:"pcs",quantity:8,minLevel:10,supplier:"Baguio Fresh Produce",expiryDate:dateOffset(2)},
    {name:"Ssamjang",category:"Sauce",unit:"tub",quantity:14,minLevel:5,supplier:"Seoul Foods Davao",expiryDate:dateOffset(90)},
    {name:"Rice",category:"Supplies",unit:"kg",quantity:32,minLevel:12,supplier:"Davao Grain Trading",expiryDate:dateOffset(180)},
    {name:"Cooking Oil",category:"Supplies",unit:"L",quantity:9,minLevel:10,supplier:"City Wholesale",expiryDate:dateOffset(150)},
    {name:"LPG",category:"Supplies",unit:"tank",quantity:4,minLevel:2,supplier:"Davao Gas Depot",expiryDate:""},
    {name:"Iced Tea",category:"Beverage",unit:"L",quantity:0,minLevel:6,supplier:"Davao Beverage Co.",expiryDate:dateOffset(30)},
    {name:"Garlic",category:"Side Dish",unit:"kg",quantity:3,minLevel:4,supplier:"Baguio Fresh Produce",expiryDate:dateOffset(-2)}
  ].map((item, index) => ({...item,id:`item-${index+1}`,createdAt:new Date().toISOString()}));
  function initialState() {
    return {
      items: seedItems,
      transactions: [
        {id:"txn-demo-1",itemId:"item-1",itemName:"Pork Belly",type:"in",quantity:20,note:"Opening stock",date:new Date(Date.now()-86400000*2).toISOString()},
        {id:"txn-demo-2",itemId:"item-1",itemName:"Pork Belly",type:"out",quantity:1.5,note:"Kitchen usage",date:new Date(Date.now()-86400000).toISOString()},
        {id:"txn-demo-3",itemId:"item-4",itemName:"Kimchi",type:"in",quantity:12,note:"Opening stock",date:new Date(Date.now()-86400000).toISOString()},
        {id:"txn-demo-4",itemId:"item-5",itemName:"Lettuce",type:"out",quantity:2,note:"Kitchen usage",date:new Date().toISOString()}
      ],
      users: [
        {id:"user-owner",username:"owner",password:"owner123",name:"Premier Owner",role:"Owner"},
        {id:"user-staff",username:"staff",password:"staff123",name:"Kitchen Staff",role:"Staff"}
      ],
      settings:{expiryWarningDays:7},
      activity:[]
    };
  }
  function normalizeState(parsed) {
    if (!parsed || !Array.isArray(parsed.items) || !Array.isArray(parsed.users)) {
      throw new Error("Stored inventory data has an invalid shape.");
    }
    parsed.transactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
    parsed.activity = Array.isArray(parsed.activity) ? parsed.activity : [];
    parsed.settings = parsed.settings || {expiryWarningDays:7};
    if (!parsed.users.some((user) => user.username === "owner") || !parsed.users.some((user) => user.username === "staff")) {
      const defaults = initialState().users;
      defaults.forEach((user) => {
        if (!parsed.users.some((existing) => existing.username === user.username)) parsed.users.push(user);
      });
    }
    return parsed;
  }
  function load() {
    const saved = localStorage.getItem(STORE_KEY);
    if (!saved) {
      const fresh = initialState();
      localStorage.setItem(STORE_KEY, JSON.stringify(fresh));
      return fresh;
    }
    return normalizeState(JSON.parse(saved));
  }
  let state;
  try {
    state = load();
  } catch (error) {
    console.error("Could not load inventory data:", error);
    state = initialState();
  }
  let database = null;
  let databaseIsReady = false;
  let serverStatus = window.location.protocol === "file:" ? "local" : "connecting";
  let serverMessage = serverStatus === "local"
    ? "This file-based session can only save data in this browser. Open the hosted site to use shared database sync."
    : "Checking the configured PostgreSQL database connection.";
  let serverRevision = 0;
  let serverSyncBusy = false;
  let serverWriteQueue = Promise.resolve();
  let localStateWasPresent = false;
  const serverPollingInterval = 1500;
  function stateRevision(value) {
    const revision = Number(value && value._revision);
    return Number.isFinite(revision) ? revision : 0;
  }
  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB is unavailable in this browser."));
        return;
      }
      const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DATABASE_STORE)) {
          request.result.createObjectStore(DATABASE_STORE);
        }
      };
      request.onsuccess = () => {
        database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => reject(request.error || new Error("Could not open the local inventory database."));
      request.onblocked = () => reject(new Error("The inventory database is blocked by another open tab. Close older system tabs and reload."));
    });
  }
  function readDatabase(db) {
    return new Promise((resolve, reject) => {
      const request = db.transaction(DATABASE_STORE, "readonly").objectStore(DATABASE_STORE).get(DATABASE_RECORD);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Could not read the local inventory database."));
    });
  }
  function writeDatabase(db, value) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(DATABASE_STORE, "readwrite");
      transaction.objectStore(DATABASE_STORE).put(value, DATABASE_RECORD);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("Could not save the local inventory database."));
      transaction.onabort = () => reject(transaction.error || new Error("The local inventory database save was aborted."));
    });
  }
  function announcePersistenceError(error) {
    const message = `Could not save inventory data: ${error.message || error}`;
    console.error(message, error);
    window.dispatchEvent(new CustomEvent("inventory:persistence-error", {detail:{message}}));
  }
  function setServerStatus(status, message) {
    const changed = serverStatus !== status || serverMessage !== message;
    serverStatus = status;
    serverMessage = message;
    if (changed) window.dispatchEvent(new CustomEvent("inventory:server-status", {detail:{status,message}}));
  }
  function serverIsConfigured() {
    return window.location.protocol === "http:" || window.location.protocol === "https:";
  }
  async function requestServer(method, stateValue) {
    const options = {method,cache:"no-store",credentials:"same-origin",headers:{}};
    if (stateValue) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify({state:stateValue});
    }
    const response = await fetch("api/state.php", options);
    let result;
    try {
      result = await response.json();
    } catch (error) {
      throw new Error(`The inventory API returned an invalid response (HTTP ${response.status}).`);
    }
    if (!response.ok) throw new Error(result.error || `PostgreSQL API returned ${response.status}.`);
    return result;
  }
  function persistCurrentState() {
    const snapshot = JSON.parse(JSON.stringify(state));
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(snapshot));
    } catch (error) {
      announcePersistenceError(error);
    }
    return writeDatabase(database, {data:snapshot});
  }
  async function pushServerState(snapshot) {
    const operation = serverWriteQueue.catch(() => {}).then(async () => {
      setServerStatus("syncing", "Synchronizing inventory changes with the shared PostgreSQL database.");
      const result = await requestServer("POST", snapshot);
      serverRevision = Number(result.revision) || serverRevision + 1;
    });
    serverWriteQueue = operation;
    await operation;
    setServerStatus("connected", "Online — connected to the shared PostgreSQL database.");
  }
  async function syncWithServer() {
    if (!serverIsConfigured() || serverSyncBusy) return;
    serverSyncBusy = true;
    try {
      const result = await requestServer("GET");
      serverRevision = Number(result.revision) || 0;
      if (!result.state) {
        await pushServerState(JSON.parse(JSON.stringify(state)));
      } else {
        const remoteState = normalizeState(result.state);
        if (localStateWasPresent && stateRevision(state) > stateRevision(remoteState)) {
          await pushServerState(JSON.parse(JSON.stringify(state)));
        } else {
          Object.assign(state, remoteState);
          await persistCurrentState();
          window.dispatchEvent(new Event("inventory:updated"));
        }
      }
      localStateWasPresent = true;
      setServerStatus("connected", "Online — connected to the shared PostgreSQL database.");
    } catch (error) {
      setServerStatus("local", `Offline — changes are saved in this browser and will synchronize when the database is reachable. ${error.message}`);
    } finally {
      serverSyncBusy = false;
    }
  }
  function startServerSync() {
    if (!serverIsConfigured()) return;
    window.setInterval(() => {
      if (serverStatus === "connected") {
        if (serverSyncBusy) return;
        serverSyncBusy = true;
        requestServer("GET").then(async (result) => {
          const revision = Number(result.revision) || 0;
          if (result.state && revision > serverRevision) {
            serverRevision = revision;
            Object.assign(state, normalizeState(result.state));
            localStateWasPresent = true;
            await persistCurrentState();
            window.dispatchEvent(new Event("inventory:updated"));
          }
          setServerStatus("connected", "Online — connected to the shared PostgreSQL database.");
        }).catch((error) => {
          setServerStatus("local", `Offline — changes are saved in this browser and will synchronize when the database is reachable. ${error.message}`);
        }).finally(() => {
          serverSyncBusy = false;
        });
      } else if (serverStatus !== "syncing") {
        syncWithServer();
      }
    }, serverPollingInterval);
  }
  const ready = openDatabase().then((db) => readDatabase(db)).then((record) => {
    let cachedState = null;
    const cachedValue = localStorage.getItem(STORE_KEY);
    if (cachedValue) cachedState = normalizeState(JSON.parse(cachedValue));
    const storedState = record && record.data ? normalizeState(record.data) : null;
    localStateWasPresent = Boolean(storedState || cachedState);
    const storedRevision = stateRevision(storedState);
    const cachedRevision = stateRevision(cachedState);
    const useCache = cachedState && (!storedState || cachedRevision > storedRevision);
    state = useCache ? cachedState : storedState || cachedState || initialState();
    state._revision = Math.max(stateRevision(state), 0);
    const needsDatabaseWrite = !storedState || Boolean(useCache);
    if (needsDatabaseWrite) state._revision = Math.max(Date.now(), state._revision + 1);
    const serialized = JSON.stringify(state);
    localStorage.setItem(STORE_KEY, serialized);
    return needsDatabaseWrite ? writeDatabase(database, {data:JSON.parse(serialized)}) : undefined;
  }).then(() => {
    return syncWithServer().then(() => {
      databaseIsReady = true;
      startServerSync();
      window.dispatchEvent(new Event("inventory:ready"));
      return state;
    });
  });
  function save() {
    if (!databaseIsReady || !database) throw new Error("The local inventory database is not ready yet.");
    state._revision = Math.max(Date.now(), stateRevision(state) + 1);
    const snapshot = JSON.parse(JSON.stringify(state));
    localStateWasPresent = true;
    let cacheError = null;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(snapshot));
    } catch (error) {
      cacheError = error;
    }
    const persistence = writeDatabase(database, {data:snapshot});
    persistence.catch(announcePersistenceError);
    if (cacheError) announcePersistenceError(cacheError);
    if (serverStatus === "connected" || serverStatus === "syncing") {
      persistence.then(() => pushServerState(snapshot)).catch((error) => {
        setServerStatus("local", `Offline — changes are saved in this browser and will synchronize when the database is reachable. ${error.message}`);
      });
    }
    return persistence;
  }
  window.addEventListener("storage", (event) => {
    if (event.key !== STORE_KEY || !event.newValue) return;
    try {
      const updated = normalizeState(JSON.parse(event.newValue));
      if (stateRevision(updated) < stateRevision(state)) return;
      Object.assign(state, updated);
      window.dispatchEvent(new Event("inventory:updated"));
    } catch (error) {
      console.error("Could not sync inventory data from another tab:", error);
    }
  });
  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  }
  function itemStatus(item) {
    const quantity = Number(item.quantity);
    if (quantity <= 0) return "Out of stock";
    if (item.expiryDate) {
      const days = Math.ceil((new Date(`${item.expiryDate}T23:59:59`).getTime() - new Date().setHours(0,0,0,0)) / 86400000);
      if (days < 0) return "Expired";
    }
    if (quantity <= Number(item.minLevel)) return "Low stock";
    if (item.expiryDate) {
      const days = Math.ceil((new Date(`${item.expiryDate}T23:59:59`).getTime() - new Date().setHours(0,0,0,0)) / 86400000);
      if (days <= Number(state.settings.expiryWarningDays || 7)) return "Expiring soon";
    }
    return "In stock";
  }
  function addActivity(text, type) {
    state.activity.unshift({id:`act-${Date.now()}-${Math.random().toString(16).slice(2,6)}`,text,type:type||"info",date:new Date().toISOString()});
    state.activity = state.activity.slice(0,40);
  }
  function recordTransaction(item, type, quantity, note, transactionDate, isWaste, expiryDate) {
    const amount = Number(quantity);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Quantity must be greater than zero.");
    const newExpiryDate = String(expiryDate || "").trim();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (newExpiryDate) {
      const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(newExpiryDate);
      const expiry = parts ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) : null;
      if (type !== "in") throw new Error("An expiry date can only be updated during stock in.");
      if (!expiry || expiry.getFullYear() !== Number(parts[1]) || expiry.getMonth() !== Number(parts[2]) - 1 || expiry.getDate() !== Number(parts[3])) {
        throw new Error("Enter a valid expiry date.");
      }
      if (expiry < today) throw new Error("The new stock expiry date cannot be in the past.");
    }
    const currentExpiry = item.expiryDate ? new Date(`${item.expiryDate}T23:59:59`).getTime() : NaN;
    if (type === "in" && Number.isFinite(currentExpiry) && currentExpiry < today.getTime() && !newExpiryDate) {
      throw new Error("This item is expired. Enter the new delivery's expiry date before restocking.");
    }
    if (type === "out" && amount > Number(item.quantity)) throw new Error(`Not enough ${item.name} in stock. Available: ${item.quantity} ${item.unit}.`);
    item.quantity = Number((Number(item.quantity) + (type === "in" ? amount : -amount)).toFixed(3));
    if (type === "in" && newExpiryDate) item.expiryDate = newExpiryDate;
    const actor = currentUser();
    const txn = {id:`txn-${Date.now()}-${Math.random().toString(16).slice(2,6)}`,itemId:item.id,itemName:item.name,type,quantity:amount,note:note || (type === "in" ? "Stock delivery" : "Kitchen usage"),date:transactionDate || new Date().toISOString(),isWaste:Boolean(isWaste),recordedBy:actor ? actor.name : "Demo"};
    state.transactions.unshift(txn);
    addActivity(`${type === "in" ? "Stock received" : isWaste ? "Spoilage logged" : "Stock used"} · ${item.name} (${amount} ${item.unit})`,type);
    save();
    return txn;
  }
  function currentUser() {
    const id = sessionStorage.getItem(SESSION_KEY);
    return id ? state.users.find((user) => user.id === id) || null : null;
  }
  async function login(username, password, role) {
    if (!databaseIsReady) return "database-not-ready";
    let user = null;
    if (serverIsConfigured() && serverStatus !== "local") {
      // Passwords are verified by the server against the hashed value in the users table.
      const response = await fetch("api/state.php?action=login", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({username: username.trim(), password})
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return "server-error";
      if (!result.ok) return "invalid";
      user = state.users.find((entry) => entry.id === result.id) || {id: result.id, role: result.role};
    } else {
      // Offline / file-based session: only accounts created in this browser still hold a local password.
      user = state.users.find((entry) => entry.username.toLowerCase() === username.trim().toLowerCase() && entry.password === password);
    }
    if (!user) return "invalid";
    if (user.role !== role) return "role-mismatch";
    sessionStorage.setItem(SESSION_KEY, user.id);
    return "success";
  }
  function logout() { sessionStorage.removeItem(SESSION_KEY); location.href = "index.html"; }
  function isOwner(user) { return Boolean(user && user.role === "Owner"); }
  window.Inventory = {get state(){  return state;},get serverStatus(){return serverStatus;},get serverMessage(){return serverMessage;},ready,databaseName:DATABASE_NAME,databaseType:"IndexedDB",save,escapeHtml,itemStatus,addActivity,recordTransaction,currentUser,login,logout,isOwner,categories,STORE_KEY,SESSION_KEY,reset(){Object.assign(state,initialState());save();}};

  if (document.body.classList.contains("landing-page")) {
    const modal = document.getElementById("login-modal");
    const form = document.getElementById("login-form");
    const errorNode = document.getElementById("login-error");
    const username = document.getElementById("username");
    let returnFocus = null;
    function openModal() {
      returnFocus = document.activeElement;
      modal.classList.add("open"); modal.setAttribute("aria-hidden","false");
      window.setTimeout(() => username.focus(), 50);
    }
    function closeModal() {
      modal.classList.remove("open"); modal.setAttribute("aria-hidden","true"); errorNode.textContent="";
      if (returnFocus) returnFocus.focus();
    }
    document.querySelectorAll(".login-trigger").forEach((button) => button.addEventListener("click",openModal));
    document.querySelector(".modal-close").addEventListener("click",closeModal);
    modal.addEventListener("click",(event)=>{if(event.target===modal)closeModal();});
    document.addEventListener("keydown",(event)=>{if(event.key==="Escape"&&modal.classList.contains("open"))closeModal();});
    document.getElementById("login-form").addEventListener("submit",(event)=>{
      event.preventDefault();
      const user=username.value.trim(), pass=document.getElementById("password").value, role=document.getElementById("login-role").value;
      if(!role){errorNode.textContent="Choose whether you are signing in as Owner or Staff.";document.getElementById("login-role").focus();return;}
      if(!user||!pass){errorNode.textContent="Enter both your username and password.";return;}
      Inventory.login(user,pass,role).catch(()=>"server-error").then((result)=>{
      if(result==="server-error"){errorNode.textContent="Could not reach the database to check your password. Please try again.";return;}
      if(result==="database-not-ready"){errorNode.textContent="The local database is still loading. Please try again in a moment.";return;}
      if(result==="role-mismatch"){errorNode.textContent="That account does not have the selected role. Choose the correct role and try again.";return;}
      if(result!=="success"){errorNode.textContent="That username and password do not match. Please try again.";return;}
      location.href="dashboard.html";
      });
    });
    const menuToggle=document.querySelector(".menu-toggle"), nav=document.querySelector(".site-nav");
    menuToggle.addEventListener("click",()=>{const open=nav.classList.toggle("open");menuToggle.setAttribute("aria-expanded",String(open));});
    nav.querySelectorAll("a").forEach((link)=>link.addEventListener("click",()=>{nav.classList.remove("open");menuToggle.setAttribute("aria-expanded","false");}));
  }
})();
