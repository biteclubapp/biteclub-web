import { supabase } from '@/lib/supabase';
import { signImageUrl } from '@/lib/imageUrl';
import {
  fetchPublicMeal, MEAL_NOT_FOUND_METADATA, mealBaseUrl, mealMetadata, mealView, type MealRpcClient, type MealView,
} from '@/lib/meal';
import { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import StickyBanner from './StickyBanner';

const APP_STORE_URL = 'https://apps.apple.com/app/id6748471652';

// BIT-682: the only read is the get_public_meal RPC (anon key). It returns no row for deleted,
// banned-author, private-club or unknown meals, so all of those 404 the same way. One RPC call and
// one signature per request, shared by generateMetadata and the page.
const getMeal = cache(async (id: string): Promise<{ view: MealView; imageUrl: string | null } | null> => {
  const row = await fetchPublicMeal(supabase as unknown as MealRpcClient, id);
  if (!row) return null;
  const view = mealView(row);
  let imageUrl: string | null = null;
  // Sign only media[0] from the RPC result, and only when it is an image.
  if (view.imageId) {
    try {
      imageUrl = await signImageUrl(view.imageId);
    } catch {
      console.error('Failed to sign meal image URL');
    }
  }
  return { view, imageUrl };
});

// Generate Open Graph metadata for social sharing
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const meal = await getMeal(id);

  if (!meal) {
    return { ...MEAL_NOT_FOUND_METADATA };
  }

  return mealMetadata(meal.view, id, meal.imageUrl, mealBaseUrl(process.env.NEXT_PUBLIC_BASE_URL));
}

export default async function MealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const meal = await getMeal(id);

  if (!meal) {
    notFound();
  }

  const { imageUrl } = meal;
  const { author, avatarUrl, title: mealTitle, description } = meal.view;

  return (
    <div className="min-h-screen bg-white">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Image 
              src="/icon.png" 
              alt="BiteClub" 
              width={40} 
              height={40}
              className="h-10 w-10"
            />
            <Image 
              src="/text-logo.png" 
              alt="BiteClub" 
              width={100} 
              height={30}
              className="h-7 w-auto"
            />
          </div>
          <a 
            href={APP_STORE_URL}
            className="px-5 py-2.5 bg-[#c71c39] text-white rounded-full font-semibold text-sm hover:opacity-90 transition-opacity"
          >
            Get the App
          </a>
        </div>
      </header>

      {/* Meal Content */}
      <main className="max-w-4xl mx-auto px-6 py-12">
        {/* Meal Image */}
        {imageUrl && (
          <div className="mb-6 rounded-2xl overflow-hidden">
            <img 
              src={imageUrl} 
              alt={mealTitle}
              className="w-full h-[400px] object-cover"
            />
          </div>
        )}

        {/* Meal Header */}
        <div className="mb-6">
          <div className="flex items-center space-x-3 mb-4">
            {avatarUrl ? (
              <img 
                src={avatarUrl} 
                alt={author}
                className="w-10 h-10 rounded-full"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-[#c71c39] flex items-center justify-center text-white font-semibold text-sm">
                {author[0].toUpperCase()}
              </div>
            )}
            <div>
              <p className="text-sm font-medium" style={{ color: '#3D352E' }}>{author}</p>
            </div>
          </div>

          <h1 className="text-3xl lg:text-4xl font-bold mb-3" style={{ color: '#3D352E' }}>{mealTitle}</h1>
          
          {description && (
            <p className="text-base mb-4" style={{ color: '#3D352E', opacity: 0.7 }}>{description}</p>
          )}
        </div>

        {/* CTA */}
        <div className="bg-gray-50 rounded-xl p-8 text-center">
          <h2 className="text-2xl font-bold mb-4" style={{ color: '#3D352E' }}>
            Want to see the full recipe?
          </h2>
          <p className="text-base mb-6" style={{ color: '#3D352E', opacity: 0.7 }}>
            Open BiteClub to view ingredients, instructions, and more delicious recipes.
          </p>
          <a 
            href={APP_STORE_URL}
            className="inline-block px-8 py-4 bg-[#c71c39] text-white rounded-full font-semibold text-base hover:opacity-90 transition-opacity"
          >
            Get the App
          </a>
        </div>
      </main>

      {/* Sticky Bottom Banner */}
      <StickyBanner />

      {/* Footer */}
      <footer className="border-t border-gray-200 mt-16 px-6 py-6 bg-white mb-20">
        <div className="max-w-4xl mx-auto text-center text-sm" style={{ color: '#3D352E', opacity: 0.5 }}>
          <p>© 2024 BiteClub. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}

