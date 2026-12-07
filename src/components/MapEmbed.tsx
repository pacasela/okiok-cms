/**
 * MapEmbed — iframe-встраивание карты по провайдеру (yandex/google/osm)
 * по координатам lat/lng. Не требует API-ключей: используются открытые
 * embed-ссылки.
 */

interface MapEmbedProps {
  lat: number;
  lng: number;
  provider?: string;
  className?: string;
  title?: string;
}

export function MapEmbed({ lat, lng, provider = 'yandex', className = '', title = 'Карта' }: MapEmbedProps) {
  // Number(null) === 0, поэтому !Number.isFinite(lat) пропускает null и
  // рендерит карту нулевой точки. Координаты (0,0) у компаний не бывают,
  // значит данных нет — карту не показываем.
  if (lat == null || lng == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;

  const coord = `${lat},${lng}`;
  let src = '';

  switch (provider) {
    case 'google':
      src = `https://maps.google.com/maps?q=${coord}&z=15&output=embed`;
      break;
    case 'osm':
      src = `https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.01}%2C${lat - 0.01}%2C${lng + 0.01}%2C${lat + 0.01}&layer=mapnik&marker=${coord}`;
      break;
    case 'yandex':
    default:
      // Яндекс.Карты embed через iframe на основе координат.
      src = `https://yandex.ru/map-widget/v1/?ll=${lng}%2C${lat}&z=15&pt=${coord}`;
      break;
  }

  return (
    <div className={`overflow-hidden rounded-2xl border border-white/10 ${className}`}>
      <iframe
        title={title}
        src={src}
        className="h-full w-full"
        loading="lazy"
        style={{ border: 0, minHeight: 240 }}
        allowFullScreen
      />
    </div>
  );
}