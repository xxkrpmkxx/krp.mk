"""Every source the app can read. Add one by listing it in BUILTIN."""

from .base import Connector
from .cyber import CertEu, CertFr, CertSe, CisaAdvisories, CisaKev, Gdelt
from .nature import Eonet, Usgs, UsgsHistory
from .radio import Eibi, RadioBrowser
from .space import CelestrakDebris, CelestrakElements, CelestrakGroups, SatnogsSatellites, SatnogsTransmitters, SpaceWeather
from .archive import Archive

BUILTIN: dict[str, Connector] = {
    c.id: c
    for c in (
        CelestrakElements(), CelestrakGroups(), CelestrakDebris(), SatnogsSatellites(), SatnogsTransmitters(), SpaceWeather(),
        Usgs(), UsgsHistory(), Eonet(), RadioBrowser(), Eibi(),
        CisaKev(), CisaAdvisories(), CertSe(), CertEu(), CertFr(), Gdelt(), Archive(),
    )
}

__all__ = ["BUILTIN", "Connector"]
