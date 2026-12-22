import type { CSSProperties } from 'react';
import TheDrink from './TheDrink';
import TheIcon from './TheIcon';
import { sample, products, prices, money } from './simulation';

interface ShopProps {
  tick: number;
  label: (key: string) => string;
}

export default function TheShopScreen({ tick, label }: ShopProps) {
  const view = sample(tick);
  if (!view) return null;
  return (
    <div className="tea" style={{ '--pulse': 1 + (tick % 3) * 0.15 } as CSSProperties}>
      <div className="tea-status">
        <b>9:41</b>
        <i></i>
        <svg width="46" height="13" viewBox="0 0 46 13" fill="currentColor" aria-hidden="true">
          <path d="M1 11V8h2v3zm4 0V6h2v5zm4 0V4h2v7zm4 0V2h2v9zM17 5q5-6 11 0l-5.5 6Z" />
          <rect x="31" y="3" width="12" height="7" rx="2" fill="none" stroke="currentColor" />
          <rect x="32" y="4" width="10" height="5" rx="1" />
          <path d="M44 5h1v3h-1z" />
        </svg>
      </div>
      <div className="tea-nav">
        <TheIcon name="prev" />
        <strong>{label('shop')}</strong>
        <TheIcon name="search" />
      </div>
      <div className="tea-art">
        <svg viewBox="0 0 240 77" preserveAspectRatio="none" aria-hidden="true">
          <circle cx="161" cy="28" r="16" fill="#f6c579" />
          <path d="M0 54 Q48 26 95 48 T187 28 T251 19 V80 H0Z" fill="#acd2b1" />
          <path d="M0 71 Q67 21 132 62 T240 26 V80 H0Z" fill="#68aa91" />
          <path d="M0 57 Q55 80 133 51 T240 48 V80 H0Z" fill="#287364" />
          <path d="M0 64 Q94 96 179 39 T240 29 V80 H0Z" fill="#144e44" />
          <path d="M91 28q4-3 7 0 2-6 7-5m11-4q3-3 5-1 2-4 5-4" fill="none" stroke="#31675b" />
        </svg>
        <b>{label('banner')}</b>
        <span>{label('fresh')}</span>
        <TheDrink variant={0} />
      </div>
      <div className="tea-menu">
        <strong>{label('menu')}</strong>
        <span>{label('shopTag')}</span>
      </div>

      {products.map((item, index) => {
        const tapped =
          (view.touch === 'first' && index === 0) || (view.touch === 'second' && index === 1);
        return (
          <div className="tea-item" key={item}>
            <div className="tea-photo">
              <TheDrink variant={index} />
            </div>
            <div className="tea-name">
              <b>{label(item)}</b>
              <span>{label(item + 'Info')}</span>
              <strong>¥{prices[index] / 100}</strong>
            </div>
            {view.count > index && <em>1</em>}
            <i className={tapped ? 'tea-plus tapped' : 'tea-plus'}>+</i>
          </div>
        );
      })}
      {view.added && (
        <div className="tea-toast">
          <TheIcon name="check" />
          {label('added')}
        </div>
      )}
      <div className="tea-bar">
        <span className={view.touch === 'basket' ? 'tapped' : undefined}>
          <TheIcon name="bag" />
          {view.count > 0 && <i>{view.count}</i>}
        </span>
        <b>{view.count ? money(view.total) : label('empty')}</b>
        <strong>{label('checkout')}</strong>
      </div>
      {view.sheet && (
        <div className="tea-shade">
          <div className="tea-sheet">
            {view.sheet === 'options' ? (
              <>
                <div className="tea-item">
                  <div className="tea-photo">
                    <TheDrink variant={0} />
                  </div>
                  <div className="tea-name">
                    <b>{label('jasmine')}</b>
                    <strong>{money(prices[0])}</strong>
                  </div>
                </div>
                <b>{label('ice')}</b>
                <div className="tea-options">
                  {['normal', 'less', 'none'].map((option) => {
                    const chosen = option === (view.lessIce ? 'less' : 'normal');
                    const tapped = option === 'less' && view.touch === 'ice';
                    return (
                      <span
                        key={option}
                        className={[chosen ? 'chosen' : '', tapped ? 'tapped' : ''].join(' ')}
                      >
                        {label(option)}
                      </span>
                    );
                  })}
                </div>
                <strong className={view.touch === 'confirm' ? 'tea-add tapped' : 'tea-add'}>
                  {label('add')}
                </strong>
              </>
            ) : (
              <>
                <b>{label('cart')}</b>
                {!view.count && (
                  <div className="tea-empty">
                    <TheIcon name="bag" />
                    {label('empty')}
                  </div>
                )}
                {products.slice(0, view.count).map((product, i) => (
                  <div key={product} className="tea-item">
                    <div className="tea-photo">
                      <TheDrink variant={i} />
                    </div>
                    <div className="tea-name">
                      <b>{label(product)}</b>
                      <span>{label(i === 0 ? 'less' : 'normal')} × 1</span>
                    </div>
                    <strong>¥{prices[i] / 100}</strong>
                  </div>
                ))}
                {view.count > 0 && (
                  <div className="tea-menu">
                    <strong>{label('total')}</strong>
                    <b>{money(view.total)}</b>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
