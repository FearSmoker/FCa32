const profiles=[
  {code:'BAR', min:2009,max:2012,shape:'4-3-3', mindset:'attacking',play:'tiki_taka',school:'possession',source:'Guardiola-era profile'},
  {code:'ESP', min:2010,max:2010,shape:'4-2-3-1', mindset:'attacking',play:'tiki_taka',school:'possession',source:'Spain 2010 profile'},
  {code:'INT', min:2010,max:2010,shape:'4-2-3-1', mindset:'defensive',play:'low_block',school:'lowblock',source:'Inter 2009–10 profile'},
  {code:'BRA', min:1970,max:1970,shape:'4-2-4', mindset:'attacking',play:'wing_play',school:'wings',source:'Brazil 1970 profile'},
  {code:'MIL', min:1989,max:1991,shape:'4-4-2', mindset:'ultra_attacking',play:'high_line',school:'press',source:'Sacchi-era profile'},
];
export const historicalProfile=(code,year)=>profiles.find(profile=>code===profile.code&&year>=profile.min&&year<=profile.max);
