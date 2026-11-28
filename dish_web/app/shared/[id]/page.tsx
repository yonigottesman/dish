'use client';

import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { ApiService, SharedRecipe } from '../../services/api';
import { useAuth } from '../../context/auth-context';
import Navbar from '../../components/navbar';

export default function SharedRecipePage() {
  const params = useParams();
  const router = useRouter();
  const dishId = params.id as string;
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [recipe, setRecipe] = useState<SharedRecipe | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  useEffect(() => {
    if (!dishId) return;
    (async () => {
      try {
        setLoading(true);
        const fetched = await ApiService.getSharedDish(dishId);
        if (!fetched) setError('This shared recipe was not found.');
        setRecipe(fetched);
      } catch {
        setError('Failed to load recipe.');
      } finally {
        setLoading(false);
      }
    })();
  }, [dishId]);

  const handleAdd = async () => {
    if (!isAuthenticated) {
      router.push(`/login?next=${encodeURIComponent(`/shared/${dishId}`)}`);
      return;
    }
    try {
      setIsAdding(true);
      const added = await ApiService.addSharedDish(dishId);
      router.push(`/recipe/${added.dish_id}`);
    } catch (err) {
      console.error('Failed to add shared recipe:', err);
      alert('Failed to save recipe. Please try again.');
      setIsAdding(false);
    }
  };

  const header = !authLoading && isAuthenticated ? <Navbar /> : (
    <nav style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
      <div className="container" style={{ padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Link href="/" style={{ fontWeight: 650, fontSize: '17px', color: 'var(--ink)', textDecoration: 'none' }}>Dish</Link>
        <Link href={`/login?next=${encodeURIComponent(`/shared/${dishId}`)}`} className="btn btn-ghost btn-sm">Sign in</Link>
      </div>
    </nav>
  );

  if (loading) {
    return (
      <div style={{ minHeight: '100vh' }}>
        {header}
        <div className="container" style={{ padding: '40px 20px' }}>
          <div className="skeleton" style={{ height: '36px', width: '60%', marginBottom: '14px' }} />
          <div className="skeleton" style={{ height: '16px', width: '85%', marginBottom: '8px' }} />
          <div className="skeleton" style={{ height: '200px', width: '100%', marginTop: '32px' }} />
        </div>
      </div>
    );
  }

  if (error || !recipe) {
    return (
      <div style={{ minHeight: '100vh' }}>
        {header}
        <div className="container" style={{ padding: '80px 20px', textAlign: 'center' }}>
          <div style={{ fontSize: '36px', marginBottom: '12px' }}>🤷</div>
          <p className="secondary" style={{ fontSize: '15px', marginBottom: '20px' }}>{error || 'Recipe not found'}</p>
          <Link href="/" className="btn btn-ghost">Go to Dish</Link>
        </div>
      </div>
    );
  }

  const isHebrew = recipe.language === 'he';
  const dir = isHebrew ? 'rtl' : 'ltr';

  return (
    <div style={{ minHeight: '100vh' }}>
      {header}
      <div className="container fade-up" style={{ padding: '32px 20px 80px' }}>
        <p className="secondary" style={{ fontSize: '13px', marginBottom: '18px' }}>
          Shared by {recipe.owner_username}
        </p>

        <div style={{ marginBottom: '32px' }}>
          <div style={{
            display: 'flex', alignItems: 'flex-start', gap: '14px', marginBottom: '14px',
            flexDirection: isHebrew ? 'row-reverse' : 'row',
          }}>
            {recipe.emoji && (
              <span style={{
                flexShrink: 0, width: '52px', height: '52px', display: 'grid', placeItems: 'center',
                fontSize: '30px', background: 'var(--surface)', border: '1px solid var(--border)',
                borderRadius: '14px', boxShadow: 'var(--shadow-sm)',
              }}>{recipe.emoji}</span>
            )}
            <h1 style={{
              fontSize: '30px', fontWeight: 650, letterSpacing: '-0.02em', color: 'var(--ink)',
              margin: 0, direction: dir, lineHeight: 1.2, paddingTop: '4px', flex: 1,
            }}>
              {recipe.title}
            </h1>
          </div>
          {recipe.description && (
            <p style={{ fontSize: '16px', color: 'var(--ink-secondary)', margin: 0, lineHeight: 1.65, direction: dir }}>
              {recipe.description}
            </p>
          )}
          {recipe.link && (
            <div style={{ marginTop: '14px' }}>
              <a href={recipe.link} target="_blank" rel="noopener noreferrer" className="badge" style={{ textDecoration: 'none' }}>
                Source
              </a>
            </div>
          )}
        </div>

        {recipe.image_ids && recipe.image_ids.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '36px', maxWidth: '440px' }}>
            {recipe.image_ids.map((imageId, index) => {
              const src = ApiService.getSharedImageUrl(dishId, imageId);
              return (
                <a key={imageId} href={src} target="_blank" rel="noopener noreferrer" style={{
                  display: 'block', borderRadius: 'var(--radius)', overflow: 'hidden',
                  border: '1px solid var(--border)', boxShadow: 'var(--shadow-sm)',
                }}>
                  <img src={src} alt={`Recipe image ${index + 1}`} style={{ display: 'block', maxWidth: '100%', height: 'auto' }} />
                </a>
              );
            })}
          </div>
        )}

        <div style={{ marginBottom: '36px' }}>
          <h2 className="section-title" style={{ marginBottom: '14px' }}>Ingredients</h2>
          <div className="card" style={{ overflow: 'hidden' }}>
            {recipe.ingredients.map((ingredient, index) => (
              <div key={index} style={{
                padding: '12px 16px', direction: dir, fontSize: '15px', color: 'var(--ink)',
                borderBottom: index < recipe.ingredients.length - 1 ? '1px solid var(--border)' : 'none',
              }}>
                {ingredient}
              </div>
            ))}
          </div>
        </div>

        <div style={{ marginBottom: '36px' }}>
          <h2 className="section-title" style={{ marginBottom: '14px' }}>Instructions</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {recipe.instructions.map((instruction, index) => (
              <div key={index} className="card" style={{
                padding: '14px 16px', display: 'flex', alignItems: 'flex-start', gap: '14px', direction: dir,
              }}>
                <span style={{
                  flexShrink: 0, width: '26px', height: '26px', borderRadius: '999px',
                  display: 'grid', placeItems: 'center', fontSize: '13px', fontWeight: 600,
                  background: 'var(--surface-muted)', color: 'var(--ink-secondary)', border: '1px solid var(--border)',
                }}>
                  {index + 1}
                </span>
                <span style={{ fontSize: '15px', color: 'var(--ink)', lineHeight: 1.6, paddingTop: '2px' }}>
                  {instruction}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div style={{ borderTop: '1px solid var(--border)', paddingTop: '24px' }}>
          <button onClick={handleAdd} disabled={isAdding || authLoading} className="btn btn-primary">
            {isAdding ? <><span className="spinner" /> Saving…</> : isAuthenticated ? 'Save to my recipes' : 'Sign in to save this recipe'}
          </button>
        </div>
      </div>
    </div>
  );
}
