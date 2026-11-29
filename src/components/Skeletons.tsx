import React from 'react';

export const TodaySkeleton: React.FC = () => {
  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full px-5 pt-6 pb-[88px]">
      <div>
        {/* Header bar skeleton */}
        <div className="flex items-center justify-between pb-3">
          <div className="w-20 h-6 skeleton rounded-lg" />
          <div className="w-24 h-6 skeleton rounded-lg" />
        </div>

        {/* Date line skeleton */}
        <div className="w-28 h-4 skeleton rounded mt-3" />

        {/* Heading & streak pill skeleton */}
        <div className="mt-2 flex items-center justify-between">
          <div className="w-44 h-8 skeleton rounded-xl" />
          <div className="w-24 h-6 skeleton rounded-full" />
        </div>

        {/* Progress bar skeleton */}
        <div className="mt-4 w-full h-2 skeleton rounded-full" />
        <div className="mt-2.5 w-32 h-4 skeleton rounded" />

        {/* Squad strip skeleton */}
        <div className="mt-5 p-4 rounded-2xl bg-white border border-card-border shadow-2xs">
          <div className="flex justify-between mb-3">
            <div className="w-24 h-4 skeleton rounded" />
            <div className="w-20 h-4 skeleton rounded" />
          </div>
          <div className="flex justify-around gap-2 pt-1">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex flex-col items-center gap-1.5">
                <div className="w-11 h-11 skeleton rounded-full" />
                <div className="w-10 h-3 skeleton rounded" />
              </div>
            ))}
          </div>
        </div>

        {/* Task rows skeleton */}
        <div className="mt-4 space-y-2.5">
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="bg-white rounded-2xl border border-card-border p-4 flex items-center justify-between min-h-[58px] shadow-2xs"
            >
              <div className="flex items-center gap-3.5 flex-1">
                <div className="w-6 h-6 skeleton rounded-full shrink-0" />
                <div className="w-3/5 h-4 skeleton rounded" />
              </div>
              <div className="w-16 h-5 skeleton rounded-lg" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const SquadSkeleton: React.FC = () => {
  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full px-5 pt-6 pb-[88px]">
      <div>
        <div className="w-20 h-6 skeleton rounded-lg pb-3" />
        <div className="w-32 h-8 skeleton rounded-xl mt-3" />
        <div className="w-48 h-4 skeleton rounded mt-2" />
        <div className="w-56 h-3 skeleton rounded mt-1.5" />

        <div className="mt-6 bg-white rounded-2xl border border-card-border overflow-hidden divide-y divide-[#F1F5F9] shadow-2xs">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="px-4 py-3.5 flex items-center justify-between min-h-[64px]">
              <div className="flex items-center gap-3.5">
                <div className="w-4 h-4 skeleton rounded" />
                <div className="w-10 h-10 skeleton rounded-full" />
                <div className="space-y-1.5">
                  <div className="w-24 h-4 skeleton rounded" />
                  <div className="w-16 h-3 skeleton rounded" />
                </div>
              </div>
              <div className="w-12 h-6 skeleton rounded-lg" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const ProgressSkeleton: React.FC = () => {
  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full px-5 pt-6 pb-[88px]">
      <div>
        <div className="w-20 h-6 skeleton rounded-lg pb-3" />
        <div className="w-36 h-8 skeleton rounded-xl mt-3" />
        <div className="w-28 h-4 skeleton rounded mt-1.5" />

        {/* 3 stats cards skeleton */}
        <div className="mt-5 grid grid-cols-3 gap-2.5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-white rounded-2xl border border-card-border p-3.5 shadow-2xs">
              <div className="w-14 h-6 skeleton rounded" />
              <div className="w-16 h-3 skeleton rounded mt-2" />
            </div>
          ))}
        </div>

        {/* Heatmap skeleton */}
        <div className="mt-4 bg-white rounded-2xl border border-card-border p-5 shadow-2xs">
          <div className="flex justify-between mb-4">
            <div className="w-28 h-4 skeleton rounded" />
            <div className="w-20 h-3 skeleton rounded" />
          </div>
          <div className="grid grid-cols-10 gap-2">
            {Array.from({ length: 40 }).map((_, i) => (
              <div key={i} className="aspect-square skeleton rounded-[8px]" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
