/* gate.js — unlocks a page encrypted by tools/build.mjs.
   The derived key (not the password) is kept on this device so the
   other pages open without asking again. */
(function(){
  "use strict";
  var P = JSON.parse(document.getElementById("payload").textContent);
  var STORE = "ae:key:" + P.salt;
  var form = document.getElementById("gate");
  var input = document.getElementById("pass");
  var remember = document.getElementById("remember");
  var msg = document.getElementById("msg");
  var subtle = window.crypto && window.crypto.subtle;

  function bytes(b64){
    var s = atob(b64), a = new Uint8Array(s.length);
    for(var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }
  function b64(buf){
    var a = new Uint8Array(buf), s = "";
    for(var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s);
  }
  function stored(){
    try{ return sessionStorage.getItem(STORE) || localStorage.getItem(STORE); }catch(e){ return null; }
  }
  function keep(raw, persist){
    try{ (persist ? localStorage : sessionStorage).setItem(STORE, raw); }catch(e){}
  }
  function forget(){
    try{ sessionStorage.removeItem(STORE); localStorage.removeItem(STORE); }catch(e){}
  }

  function open(key){
    return subtle.decrypt({ name: "AES-GCM", iv: bytes(P.iv) }, key, bytes(P.ct)).then(function(buf){
      var html = new TextDecoder().decode(buf);
      document.open();
      document.write(html);
      document.close();
    });
  }

  function showForm(text){
    form.hidden = false;
    msg.textContent = text || "";
    input.focus();
  }

  if(!subtle){ showForm("This browser cannot decrypt the page."); return; }

  var raw = stored();
  if(raw){
    subtle.importKey("raw", bytes(raw), "AES-GCM", false, ["decrypt"])
      .then(open)
      .catch(function(){ forget(); showForm(); });
  }else{
    showForm();
  }

  form.addEventListener("submit", function(e){
    e.preventDefault();
    var pass = input.value;
    if(!pass) return;
    msg.textContent = "Unlocking…";
    form.querySelector("button").disabled = true;
    subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"])
      .then(function(material){
        return subtle.deriveKey(
          { name: "PBKDF2", salt: bytes(P.salt), iterations: P.iter, hash: "SHA-256" },
          material, { name: "AES-GCM", length: 256 }, true, ["decrypt"]
        );
      })
      .then(function(key){
        return subtle.exportKey("raw", key).then(function(r){
          return open(key).then(function(){ keep(b64(r), remember.checked); });
        });
      })
      .catch(function(){
        form.querySelector("button").disabled = false;
        input.select();
        msg.textContent = "Wrong password";
        msg.className = "bad";
      });
  });
})();
