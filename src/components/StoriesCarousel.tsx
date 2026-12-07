import type { ShopFeedItem } from '@/lib/types';
import { FadeUp } from '@/components/ui/FadeUp';
import { StoryCard } from '@/components/StoryCard';

interface StoriesCarouselProps {
  stories: ShopFeedItem[];
  onStoryClick?: (storyId: string) => void;
}

export function StoriesCarousel({ stories, onStoryClick }: StoriesCarouselProps) {
  if (stories.length === 0) return null;

  return (
    <FadeUp delay={0.05} y={16}>
      <div
        className="flex gap-5 overflow-x-auto pb-2 pt-1"
        style={
          {
            scrollbarWidth: 'none',
            msOverflowStyle: 'none',
            ['::-webkit-scrollbar' as string]: { display: 'none' },
          } as React.CSSProperties
        }
      >
        {stories.map((s) => (
          <StoryCard
            key={s.id}
            name={s.owner.name}
            avatar={s.owner.avatar}
            cover={s.media_url}
            coverImage={s.cover_image}
            mediaType={s.media_type}
            onClick={() => onStoryClick?.(s.id)}
          />
        ))}
      </div>
    </FadeUp>
  );
}
