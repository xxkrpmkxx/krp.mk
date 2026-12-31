// Short explanations, offered where the words turn up.
export const GLOSSARY: Record<string, { word: string; text: string; match: RegExp }> = {
  downlink: { word: 'Downlink', text: 'The radio path from a satellite to the ground. The path up to it is the uplink.', match: /downlink|transmitter/i },
  modulation: { word: 'Modulation', text: 'How information is laid onto a radio wave: by changing its strength, its frequency or its phase.', match: /\b(AM|FM|SSB|USB|LSB|CW|[GA]?FSK|[BQ]?PSK|QAM|modulat)/ },
  orbit: { word: 'Orbit', text: 'A satellite falls all the time, but moves sideways so fast that it keeps missing the Earth. Low orbits take about 90 minutes, geostationary ones a day.', match: /\bLEO\b|\bMEO\b|\bGEO\b|\bHEO\b|orbit/ },
  elements: { word: 'Orbital elements', text: 'A handful of numbers that describe an orbit at one moment. A model called SGP4 works out the position from them. The older they are, the less exact it is.', match: /elements|SGP4|km up/i },
  cve: { word: 'CVE', text: 'A public number for one specific security flaw, so that everyone means the same one.', match: /CVE-/ },
  kev: { word: 'KEV', text: "CISA's list of flaws that someone is known to have used. Being on it says nothing about who was hit.", match: /exploited|KEV/i },
  ransomware: { word: 'Ransomware', text: 'Malicious software that locks files and demands money. Many groups also copy the data and threaten to publish it.', match: /ransomware/i },
  supply: { word: 'Supply chain attack', text: "Getting in through something the victim trusts: a supplier's software, an update or a service.", match: /supply.chain/i },
  attack: { word: 'ATT&CK', text: "MITRE's public catalog of how intruders behave. The numbers, such as T1486, let reports be compared.", match: /T\d{4}/ },
  magnitude: { word: 'Magnitude', text: 'The size of an earthquake at its source. One step up means about 32 times more energy.', match: /magnitude/i },
  kp: { word: 'K index', text: "How disturbed Earth's magnetic field is over three hours, from 0 to 9. Five and up is a geomagnetic storm.", match: /K index|geomagnetic|K-index/i },
  shortwave: { word: 'Shortwave', text: 'Roughly 3 to 30 MHz. The upper atmosphere bends it back down, so it can go round the world, best at night on low frequencies and by day on high ones.', match: /shortwave|\bHF\b/i },
  allocation: { word: 'Allocation', text: 'What a band is set aside for. It is a rule on paper, and says nothing about who is transmitting now.', match: /band|allocat/i },
}

export const terms = (text: string) => Object.entries(GLOSSARY).filter(([, g]) => g.match.test(text)).slice(0, 4)
