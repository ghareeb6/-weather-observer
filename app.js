const CITIES = {
  riyadh:{name:"الرياض",lat:24.7136,lon:46.6753},
  jeddah:{name:"جدة",lat:21.4858,lon:39.1925},
  makkah:{name:"مكة المكرمة",lat:21.3891,lon:39.8579},
  madinah:{name:"المدينة المنورة",lat:24.5247,lon:39.5692},
  dammam:{name:"الدمام",lat:26.4207,lon:50.0888},
  tabuk:{name:"تبوك",lat:28.3838,lon:36.5550},
  hail:{name:"حائل",lat:27.5114,lon:41.7208},
  abha:{name:"أبها",lat:18.2164,lon:42.5053},
  jazan:{name:"جازان",lat:16.8892,lon:42.5511},
  sakaka:{name:"سكاكا",lat:29.9697,lon:40.2064}
};
const $ = id => document.getElementById(id);
const citySelect = $("city-select");
let activeCity = "riyadh";
let requestController;
let rainMap;
const mapMarkers = {};
let radarLayer;
let radarRefreshTimer=null;
let radarAgeTimer=null;
let radarRequestInFlight=false;
let radarRequestController=null;
let latestRadarFrameTime=null;
let radarFrames=[];
let radarHost=null;
let radarSelectedIndex=-1;
let radarPlaybackTimer=null;
const RADAR_REFRESH_MS=5*60*1000;
const RADAR_STALE_MS=15*60*1000;

function initMap(){
  if(!window.L||$("saudi-map").dataset.ready)return;
  $("saudi-map").dataset.ready="true";
  rainMap=L.map("saudi-map",{scrollWheelZoom:false}).setView([24.2,44.8],5);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{
    maxZoom:18,
    attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>'
  }).addTo(rainMap);
  Object.entries(CITIES).forEach(([key,city])=>{
    const marker=L.marker([city.lat,city.lon],{
      title:city.name,
      icon:L.divIcon({className:"",html:'<span class="city-marker"></span>',iconSize:[20,20],iconAnchor:[10,10]})
    }).addTo(rainMap);
    marker.bindPopup("<strong>"+city.name+"</strong><br>اضغط لعرض توقعات المدينة");
    marker.on("click",()=>loadCity(key));
    mapMarkers[key]=marker;
  });
  updateMapSelection("riyadh");
}
async function setRadarVisible(visible){
  const status=$("radar-status");
  if(!visible){
    if(radarRequestController){
      radarRequestController.abort();
      radarRequestController=null;
      radarRequestInFlight=false;
    }
    if(radarRefreshTimer){window.clearInterval(radarRefreshTimer);radarRefreshTimer=null;}
    if(radarAgeTimer){window.clearInterval(radarAgeTimer);radarAgeTimer=null;}
    stopRadarPlayback();
    if(radarLayer&&rainMap)rainMap.removeLayer(radarLayer);
    radarLayer=null;
    latestRadarFrameTime=null;
    radarFrames=[];radarHost=null;radarSelectedIndex=-1;
    $("radar-timeline").hidden=true;
    status.textContent="طبقة الرادار متوقفة";
    return;
  }
  if(!rainMap){status.textContent="الخريطة غير جاهزة";return;}
  if(!radarRefreshTimer){
    radarRefreshTimer=window.setInterval(()=>{
      if($("radar-toggle").checked)refreshRadarFrame(true);
    },RADAR_REFRESH_MS);
  }
  if(!radarAgeTimer){
    radarAgeTimer=window.setInterval(()=>{
      if($("radar-toggle").checked)updateRadarStatus();
    },60*1000);
  }
  await refreshRadarFrame(false);
}
function formatRadarFrameTime(timestamp){
  return new Intl.DateTimeFormat("ar-SA",{
    day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:"Asia/Riyadh"
  }).format(new Date(timestamp*1000));
}
function updateRadarStatus(prefix=""){
  const status=$("radar-status");
  const displayedFrame=radarFrames[radarSelectedIndex];
  const displayedTime=displayedFrame?.time??latestRadarFrameTime;
  if(!displayedTime)return;
  const ageMs=Date.now()-displayedTime*1000;
  const ageMinutes=Math.max(0,Math.floor(ageMs/60000));
  const ageText=ageMinutes<1?"أقل من دقيقة":ageMinutes+" دقيقة";
  const freshness=ageMs>RADAR_STALE_MS
    ?" · تنبيه: الإطار المعروض قديم وقد لا يعكس الحالة الحالية"
    :" · التغطية تختلف حسب المنطقة";
  const isLatest=displayedTime===latestRadarFrameTime;
  const label=isLatest?"أحدث إطار متاح":"الإطار المعروض";
  status.textContent=(prefix?prefix+" · ":"")+label+": "+formatRadarFrameTime(displayedTime)+" (عمره "+ageText+")"+freshness;
}
function stopRadarPlayback(){
  if(radarPlaybackTimer){window.clearInterval(radarPlaybackTimer);radarPlaybackTimer=null;}
  const playButton=$("radar-play-btn");
  if(playButton)playButton.textContent="▶ تشغيل";
}
function updateRadarTimelineLabel(){
  if(radarSelectedIndex<0||!radarFrames[radarSelectedIndex])return;
  const frame=radarFrames[radarSelectedIndex];
  $("radar-frame-time").textContent="الإطار المعروض: "+formatRadarFrameTime(frame.time);
  $("radar-time-slider").value=String(radarSelectedIndex);
  $("radar-frame-count").textContent=(radarSelectedIndex+1)+" / "+radarFrames.length+" إطار";
}
function showRadarFrame(index){
  if(!radarHost||!rainMap||!radarFrames[index])return;
  const frame=radarFrames[index];
  const tileUrl=radarHost+frame.path+"/256/{z}/{x}/{y}/2/1_0.png";
  const nextLayer=L.tileLayer(tileUrl,{
    opacity:.72,maxNativeZoom:7,maxZoom:18,
    attribution:'Weather data by <a href="https://www.rainviewer.com/" target="_blank" rel="noopener noreferrer">RainViewer</a>'
  });
  nextLayer.addTo(rainMap);
  if(radarLayer)rainMap.removeLayer(radarLayer);
  radarLayer=nextLayer;
  radarSelectedIndex=index;
  updateRadarTimelineLabel();
  const isLatest=index===radarFrames.length-1;
  updateRadarStatus(isLatest?"":"يعرض إطارًا سابقًا");
}
function renderRadarTimeline(){
  const timeline=$("radar-timeline");
  if(!radarFrames.length){timeline.hidden=true;return;}
  timeline.hidden=false;
  const slider=$("radar-time-slider");
  slider.min="0";slider.max=String(radarFrames.length-1);
  $("radar-play-btn").disabled=radarFrames.length<2;
  $("radar-latest-btn").disabled=false;
  updateRadarTimelineLabel();
}
async function refreshRadarFrame(automatic){
  if(radarRequestInFlight||!rainMap||!$("radar-toggle").checked)return;
  const controller=new AbortController();
  radarRequestController=controller;
  radarRequestInFlight=true;
  const status=$("radar-status");
  if(!automatic)status.textContent="جاري تحديث صور الرادار…";
  try{
    const response=await fetch("https://api.rainviewer.com/public/weather-maps.json",{
      cache:"no-store",headers:{Accept:"application/json"},signal:controller.signal
    });
    if(!response.ok)throw new Error("تعذر الوصول إلى خدمة الرادار.");
    const data=await response.json();
    if(radarRequestController!==controller||!$("radar-toggle").checked)return;
    const allFrames=data.radar?.past||[];
    const cutoff=Math.floor(Date.now()/1000)-60*60;
    const frames=allFrames.filter(frame=>Number.isFinite(frame.time)&&frame.time>=cutoff&&frame.path);
    if(!data.host||!frames.length)throw new Error("لا تتوفر إطارات رادارية ضمن آخر ساعة حاليًا.");
    const previousTime=radarSelectedIndex>=0?radarFrames[radarSelectedIndex]?.time:null;
    const wasAtLatest=radarSelectedIndex<0||radarSelectedIndex===radarFrames.length-1;
    radarHost=data.host;
    radarFrames=frames;
    latestRadarFrameTime=frames[frames.length-1].time;
    let nextIndex=frames.length-1;
    if(!wasAtLatest&&previousTime!==null){
      const exactIndex=frames.findIndex(frame=>frame.time===previousTime);
      if(exactIndex>=0)nextIndex=exactIndex;
      else{
        const earlier=frames.map((frame,index)=>({time:frame.time,index})).filter(item=>item.time<=previousTime);
        if(earlier.length)nextIndex=earlier[earlier.length-1].index;
      }
    }
    renderRadarTimeline();
    showRadarFrame(nextIndex);
  }catch(error){
    if(error.name==="AbortError"||radarRequestController!==controller)return;
    if(latestRadarFrameTime){
      updateRadarStatus("تعذر تحديث الإطارات؛ نحتفظ بآخر صورة");
    }else{
      status.textContent="الرادار غير متاح حاليًا";
    }
    if(!automatic)showToast(error.message||"تعذر تحديث صورة الرادار.");
  }finally{
    if(radarRequestController===controller){
      radarRequestController=null;
      radarRequestInFlight=false;
    }
  }
}

window.addEventListener("focus",()=>{
  if($("radar-toggle")?.checked)refreshRadarFrame(true);
});
document.addEventListener("visibilitychange",()=>{
  if(!document.hidden&&$("radar-toggle")?.checked)refreshRadarFrame(true);
});
function updateMapSelection(key){
  if(!rainMap)return;
  Object.entries(mapMarkers).forEach(([cityKey,marker])=>{
    const selected=cityKey===key;
    marker.setIcon(L.divIcon({
      className:"",
      html:'<span class="city-marker'+(selected?" selected":"")+'"></span>',
      iconSize:[20,20],iconAnchor:[10,10]
    }));
    if(selected)marker.openPopup();
  });
  const city=CITIES[key];
  if(city)rainMap.panTo([city.lat,city.lon],{animate:true,duration:.5});
}
function weatherInfo(code){
  if(code===0)return {label:"سماء صافية",icon:"☀️"};
  if([1,2].includes(code))return {label:"غائم جزئيًا",icon:"🌤️"};
  if(code===3)return {label:"غائم",icon:"☁️"};
  if([45,48].includes(code))return {label:"ضباب",icon:"🌫️"};
  if([51,53,55,56,57].includes(code))return {label:"رذاذ",icon:"🌦️"};
  if([61,63,65,66,67,80,81,82].includes(code))return {label:"أمطار",icon:"🌧️"};
  if([71,73,75,77,85,86].includes(code))return {label:"تساقط ثلجي",icon:"🌨️"};
  if([95,96,99].includes(code))return {label:"عواصف رعدية",icon:"⛈️"};
  return {label:"حالة جوية متغيرة",icon:"🌥️"};
}
function formatDay(value,options={weekday:"long",day:"numeric",month:"short"}){
  return new Intl.DateTimeFormat("ar-SA",options).format(new Date(value+"T12:00:00"));
}
function formatHour(value){
  return new Intl.DateTimeFormat("ar-SA",{hour:"numeric",minute:"2-digit",hour12:true,timeZone:"Asia/Riyadh"}).format(new Date(value));
}
function setLoading(){
  $("hourly-list").innerHTML='<div class="loading-card">يتم تحميل التوقعات…</div>';
  $("daily-list").innerHTML='<div class="loading-card">يتم تحميل التوقعات…</div>';
  $("weather-summary").textContent="جاري جلب التوقعات…";
}
function showToast(message){
  const toast=$("toast");toast.textContent=message;toast.classList.add("show");
  window.setTimeout(()=>toast.classList.remove("show"),2800);
}
function renderHourly(hourly,currentTime){
  const times=hourly.time||[];
  let start=times.findIndex(t=>t>=currentTime);
  if(start<0)start=0;
  const entries=times.slice(start,start+6).map((time,i)=>{
    const index=start+i;
    const chance=hourly.precipitation_probability?.[index];
    const amount=hourly.rain?.[index];
    return {time,chance,amount};
  });
  $("hourly-list").innerHTML=entries.map(item=>`
    <article class="hour-card">
      <div class="hour-time">${formatHour(item.time)}</div>
      <div class="hour-icon">🌧️</div>
      <div class="hour-rain">${Number.isFinite(item.chance)?item.chance+"%":"—"}</div>
      <div class="hour-mm">${Number.isFinite(item.amount)?item.amount.toFixed(1)+" ملم":"— ملم"}</div>
    </article>`).join("")||'<div class="loading-card">لا تتوفر بيانات ساعية.</div>';
}
function renderFog(hourly,currentTime,sourceLabel){
  const times=hourly.time||[];
  let start=times.findIndex(t=>t>=currentTime);
  if(start<0)start=0;
  const entries=times.slice(start,start+48).map((time,i)=>{
    const index=start+i,code=hourly.weather_code?.[index];
    const visibility=hourly.visibility?.[index];
    const isWmoFog=code===45||code===48;
    const lowVisibility=Number.isFinite(visibility)&&visibility<=1000;
    const isFog=isWmoFog||lowVisibility;
    return {time,visibility,humidity:hourly.relative_humidity_2m?.[index],isFog,isWmoFog,isDense: Number.isFinite(visibility)&&visibility<=500,code};
  }).filter(item=>item.isFog);
  const target=$("fog-list");
  const sourceNote=$("fog-source-note");
  if(sourceNote)sourceNote.textContent="مصدر التقدير: Open-Meteo — "+sourceLabel+". الرؤية توقع نموذجي وليست قياسًا ميدانيًا.";
  if(!entries.length){
    target.innerHTML='<div class="fog-empty">لا تظهر مؤشرات ضباب أو انخفاض رؤية خلال الـ48 ساعة القادمة وفق هذا النموذج.</div>';
    return;
  }
  target.innerHTML=entries.map(item=>{
    const visibilityKm=Number.isFinite(item.visibility)?(item.visibility/1000).toFixed(1)+" كم":"غير متاح";
    const severity=item.isWmoFog
      ? (item.isDense?"ضباب كثيف":"ضباب")
      : (item.isDense?"انخفاض رؤية شديد — ضباب محتمل":"انخفاض رؤية — ضباب محتمل");
    const dayLabel=formatDay(item.time.slice(0,10),{weekday:"long",day:"numeric",month:"long"});
    return `<article class="fog-card">
      <div class="fog-time">${dayLabel} · ${formatHour(item.time)}</div>
      <div class="fog-icon" aria-hidden="true">🌫️</div>
      <div class="fog-level">${severity}</div>
      <div class="fog-visibility">الرؤية: ${visibilityKm}</div>
      <div class="fog-humidity">الرطوبة: ${Number.isFinite(item.humidity)?item.humidity+"%":"غير متاحة"}</div>
    </article>`;
  }).join("");
}
async function loadFogForecast(city,currentTime,fallbackHourly,signal){
  const params=new URLSearchParams({
    latitude:city.lat,longitude:city.lon,
    hourly:"weather_code,visibility,relative_humidity_2m",
    forecast_days:"3",timezone:"Asia/Riyadh"
  });
  try{
    const response=await fetch("https://api.open-meteo.com/v1/gfs?"+params,{signal,headers:{Accept:"application/json"}});
    if(!response.ok)throw new Error("GFS "+response.status);
    const data=await response.json();
    if(!data.hourly?.time?.length)throw new Error("بيانات الضباب غير مكتملة");
    renderFog(data.hourly,currentTime,"نموذج GFS العالمي");
  }catch(error){
    if(error.name==="AbortError")return;
    renderFog(fallbackHourly,currentTime,"النموذج الأساسي Best Match (احتياطي)");
  }
}
function renderDaily(daily){
  const dates=daily.time||[];
  $("daily-list").innerHTML=dates.map((date,i)=>{
    const info=weatherInfo(daily.weather_code?.[i]);
    const chance=daily.precipitation_probability_max?.[i];
    const amount=daily.rain_sum?.[i];
    return `
      <article class="daily-row">
        <div><div class="daily-day">${i===0?"اليوم":formatDay(date,{weekday:"long"})}</div><div class="daily-muted">${formatDay(date,{day:"numeric",month:"long"})}</div></div>
        <div><span aria-hidden="true">${info.icon}</span> <span class="daily-muted">${info.label}</span></div>
        <div><div class="daily-muted">احتمال الأمطار</div><div class="daily-value">${Number.isFinite(chance)?chance+"%":"—"}</div></div>
        <div><div class="daily-muted">كمية الهطول</div><div class="daily-value">${Number.isFinite(amount)?amount.toFixed(1)+" ملم":"—"}</div></div>
      </article>`;
  }).join("")||'<div class="loading-card">لا تتوفر بيانات يومية.</div>';
}
async function loadCity(key){
  const city=CITIES[key];if(!city)return;
  activeCity=key;citySelect.value=key;updateMapSelection(key);
  document.querySelectorAll(".city-tile").forEach(tile=>tile.classList.toggle("active",tile.dataset.city===key));
  $("selected-city").textContent=city.name;
  setLoading();
  if(requestController)requestController.abort();
  requestController=new AbortController();
  const controller=requestController;
  const params=new URLSearchParams({
    latitude:city.lat,longitude:city.lon,
    current:"temperature_2m,precipitation,weather_code,wind_speed_10m",
    hourly:"precipitation_probability,rain,weather_code,visibility,relative_humidity_2m",
    daily:"precipitation_probability_max,rain_sum,weather_code",
    forecast_days:"3",timezone:"Asia/Riyadh"
  });
  try{
    const response=await fetch("https://api.open-meteo.com/v1/forecast?"+params,{signal:controller.signal,headers:{Accept:"application/json"}});
    if(!response.ok)throw new Error("تعذر الاتصال بمصدر التوقعات ("+response.status+")");
    const data=await response.json();
    if(!data.current||!data.daily||!data.hourly)throw new Error("وصلت بيانات غير مكتملة.");
    const todayChance=data.daily.precipitation_probability_max?.[0];
    const todayAmount=data.daily.rain_sum?.[0];
    const current=data.current;
    const info=weatherInfo(current.weather_code);
    $("weather-summary").textContent=info.label;
    $("weather-symbol").textContent=info.icon;
    $("rain-chance").textContent=Number.isFinite(todayChance)?todayChance+"%":"غير متاح";
    $("rain-amount").textContent=Number.isFinite(todayAmount)?todayAmount.toFixed(1)+" ملم":"غير متاح";
    $("temperature").textContent=Number.isFinite(current.temperature_2m)?Math.round(current.temperature_2m)+"°":"—";
    $("wind-speed").textContent=Number.isFinite(current.wind_speed_10m)?Math.round(current.wind_speed_10m)+" كم/س":"—";
    const fetchedAt=new Date();
    $("updated-at").textContent="وقت بيانات الحالة: "+formatHour(current.time)+" · جلب المرصد: "+formatHour(fetchedAt.toISOString());
    $("today-label").textContent="تاريخ اليوم: "+formatDay(data.daily.time[0]);
    renderHourly(data.hourly,current.time);
    renderDaily(data.daily);
    loadFogForecast(city,current.time,data.hourly,controller.signal);
  }catch(error){
    if(error.name==="AbortError")return;
    $("weather-summary").textContent="تعذر تحميل التوقعات";
    $("updated-at").textContent=error.message||"تحقق من اتصال الإنترنت ثم أعد المحاولة.";
    $("hourly-list").innerHTML='<div class="loading-card">تعذر تحميل البيانات. حاول التحديث بعد قليل.</div>';
    $("daily-list").innerHTML='<div class="loading-card">التوقعات غير متاحة حاليًا.</div>';
    showToast("لم نتمكن من جلب بيانات الطقس.");
  }
}
citySelect.addEventListener("change",event=>loadCity(event.target.value));
$("refresh-btn").addEventListener("click",()=>loadCity(activeCity));
$("radar-toggle").addEventListener("change",event=>setRadarVisible(event.target.checked));
$("radar-time-slider").addEventListener("input",event=>{
  stopRadarPlayback();
  showRadarFrame(Number(event.target.value));
});
$("radar-latest-btn").addEventListener("click",()=>{
  stopRadarPlayback();
  showRadarFrame(radarFrames.length-1);
});
$("radar-play-btn").addEventListener("click",()=>{
  if(radarPlaybackTimer){stopRadarPlayback();return;}
  if(radarFrames.length<2)return;
  if(radarSelectedIndex>=radarFrames.length-1)showRadarFrame(0);
  $("radar-play-btn").textContent="Ⅱ إيقاف";
  radarPlaybackTimer=window.setInterval(()=>{
    if(radarSelectedIndex>=radarFrames.length-1){stopRadarPlayback();return;}
    showRadarFrame(radarSelectedIndex+1);
  },1200);
});
const imergImage=$("nasa-imerg-image");
if(imergImage){
  imergImage.addEventListener("error",()=>{
    imergImage.hidden=true;
    $("satellite-image-status").hidden=false;
  });
}
document.querySelectorAll(".city-tile").forEach(tile=>tile.addEventListener("click",()=>loadCity(tile.dataset.city)));
$("today-label").textContent="مرصد الطقس في السعودية";
initMap();
loadCity(activeCity);
